import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';

// "Запомни ме": 30 дни, подновяват се при всяко ползване.
const REMEMBER_ME_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
// Без "Запомни ме": докато браузърът е отворен, но най-много 12 часа.
const SESSION_ONLY_LIFETIME_MS = 12 * 60 * 60 * 1000;
// Два таба или прекъсната връзка могат легитимно да ползват
// един и същ токен почти едновременно.
const REUSE_GRACE_PERIOD_MS = 30 * 1000;
// Сменени и отменени токени се пазят 7 дни, за да се разпознава
// повторна употреба, после се трият.
const STALE_TOKEN_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export interface IssuedRefreshToken {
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

    await this.prisma.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: hashToken(token),
        rememberMe,
        expiresAt,
      },
    });

    return { token, expiresAt, rememberMe };
  }

  /**
   * Проверява токена, маркира го като използван и издава нов от същата верига.
   * Ако вече използван токен се появи отново (извън толеранса), приемаме,
   * че е откраднат, и отменяме цялата верига.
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
      const current = await this.prisma.refreshToken.findUnique({
        where: { id: existing.id },
        select: { rotatedAt: true, revokedAt: true },
      });

      const rotatedRecently =
        current?.rotatedAt != null &&
        current.revokedAt == null &&
        now.getTime() - current.rotatedAt.getTime() <= REUSE_GRACE_PERIOD_MS;

      if (!rotatedRecently) {
        await this.revokeFamily(existing.familyId);
        throw this.invalidSession();
      }
    }

    const refresh = await this.issue(
      existing.userId,
      existing.rememberMe,
      existing.familyId,
    );

    await this.cleanupForUser(existing.userId);

    return { userId: existing.userId, refresh };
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