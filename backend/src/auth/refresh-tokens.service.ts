import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';

// "Запомни ме": 30 дни, подновяват се при всяко ползване.
const REMEMBER_ME_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
// Без "Запомни ме": докато браузърът е отворен, но най-много 12 часа.
const SESSION_ONLY_LIFETIME_MS = 12 * 60 * 60 * 1000;
// Два таба могат да обновят почти едновременно – и двата отговора са легитимни.
const CONCURRENT_REFRESH_GRACE_MS = 30 * 1000;
// Отговорът с новия токен може да се изгуби (проксито прекъсва, докато
// сървърът се събужда). Ако новият токен още не е ползван, позволяваме
// повторен опит със стария в рамките на този прозорец.
const LOST_RESPONSE_RETRY_WINDOW_MS = 5 * 60 * 1000;
// Сменени и отменени токени се пазят 7 дни, за да се разпознава
// повторна употреба, после се трият.
const STALE_TOKEN_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export interface IssuedRefreshToken {
  id: string;
  token: string;
  expiresAt: Date;
  rememberMe: boolean;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class RefreshTokensService {
  constructor(private readonly prisma: PrismaService) { }

  async issue(
    userId: string,
    rememberMe: boolean,
    familyId: string = randomUUID(),
  ): Promise<IssuedRefreshToken> {
    const token = randomBytes(32).toString('base64url');
    const lifetime = rememberMe
      ? REMEMBER_ME_LIFETIME_MS
      : SESSION_ONLY_LIFETIME_MS;
    const expiresAt = new Date(Date.now() + lifetime);

    const created = await this.prisma.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: hashToken(token),
        rememberMe,
        expiresAt,
      },
      select: { id: true },
    });

    return { id: created.id, token, expiresAt, rememberMe };
  }

  /**
   * Проверява токена, маркира го като използван и издава нов от същата верига.
   * Ако вече сменен токен се появи отново и не е легитимен повторен опит,
   * приемаме, че е откраднат, и отменяме цялата верига.
   */
  async rotate(
    token: string,
  ): Promise<{ userId: string; refresh: IssuedRefreshToken }> {
    const now = new Date();

    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(token) },
    });

    if (!existing || existing.revokedAt || existing.expiresAt <= now) {
      throw this.invalidSession();
    }

    // Атомарно: при паралелни заявки само една успява да го маркира.
    const claimed = await this.prisma.refreshToken.updateMany({
      where: { id: existing.id, rotatedAt: null, revokedAt: null },
      data: { rotatedAt: now },
    });

    if (claimed.count !== 1) {
      const isLegitimateRetry = await this.allowRepeatedRotation(
        existing.id,
        now,
      );

      if (!isLegitimateRetry) {
        await this.revokeFamily(existing.familyId);
        throw this.invalidSession();
      }
    }

    const refresh = await this.issue(
      existing.userId,
      existing.rememberMe,
      existing.familyId,
    );

    await this.prisma.refreshToken.update({
      where: { id: existing.id },
      data: { replacedById: refresh.id },
    });

    await this.cleanupForUser(existing.userId);

    return { userId: existing.userId, refresh };
  }

  /**
   * Решава дали вече сменен токен може да бъде сменен отново.
   */
  private async allowRepeatedRotation(
    tokenId: string,
    now: Date,
  ): Promise<boolean> {
    const current = await this.prisma.refreshToken.findUnique({
      where: { id: tokenId },
      select: { rotatedAt: true, revokedAt: true, replacedById: true },
    });

    if (!current?.rotatedAt || current.revokedAt) {
      return false;
    }

    const sinceRotation = now.getTime() - current.rotatedAt.getTime();

    // Почти едновременни заявки (два таба) – оставяме и двата нови токена.
    if (sinceRotation <= CONCURRENT_REFRESH_GRACE_MS) {
      return true;
    }

    if (sinceRotation > LOST_RESPONSE_RETRY_WINDOW_MS) {
      return false;
    }

    // Сменен е, но наследник не е записан (сървърът е спрял по средата) –
    // никой няма по-нов токен, повторният опит е безопасен.
    if (!current.replacedById) {
      return true;
    }

    const successor = await this.prisma.refreshToken.findUnique({
      where: { id: current.replacedById },
      select: { rotatedAt: true, revokedAt: true },
    });

    // Наследникът вече е ползван – някой наистина има по-нов токен.
    if (!successor || successor.rotatedAt || successor.revokedAt) {
      return false;
    }

    // Наследникът никога не е ползван – отговорът най-вероятно се е изгубил.
    // Отменяме го и ще издадем нов.
    await this.prisma.refreshToken.updateMany({
      where: { id: current.replacedById, revokedAt: null },
      data: { revokedAt: now },
    });

    return true;
  }

  /** Връща rememberMe на активен токен или null. */
  async findRememberMe(token: string): Promise<boolean | null> {
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(token) },
      select: { rememberMe: true, revokedAt: true },
    });

    return existing && !existing.revokedAt ? existing.rememberMe : null;
  }

  async revokeByToken(token: string): Promise<void> {
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(token) },
      select: { familyId: true },
    });

    if (existing) {
      await this.revokeFamily(existing.familyId);
    }
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async cleanupForUser(userId: string): Promise<void> {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - STALE_TOKEN_RETENTION_MS);

    await this.prisma.refreshToken.deleteMany({
      where: {
        userId,
        OR: [
          { expiresAt: { lt: now } },
          { rotatedAt: { lt: staleBefore } },
          { revokedAt: { lt: staleBefore } },
        ],
      },
    });
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private invalidSession() {
    return new UnauthorizedException('Сесията е изтекла. Моля, влез отново.');
  }
}