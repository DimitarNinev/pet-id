import {
  ConflictException,
  Injectable,
  UnauthorizedException,
  BadRequestException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash, compare } from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service.js';
import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { UpdateProfileDto } from './dto/update-profile.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { createHash, randomBytes } from 'node:crypto';
import { EmailService } from '../email/email.service.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import {
  RefreshTokensService,
  type IssuedRefreshToken,
} from './refresh-tokens.service.js';

// Заключване на профил след грешни пароли.
const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const FAILED_LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

// Лимит на писмата за нова парола към един имейл.
const MAX_RESET_REQUESTS_PER_WINDOW = 3;
const RESET_REQUEST_WINDOW_MS = 60 * 60 * 1000;

const FORGOT_PASSWORD_RESPONSE = {
  message:
    'Ако съществува профил с този имейл, ще получиш инструкции за възстановяване на паролата.',
};

// Полетата, които влизат в сесията. tokenVersion не се връща към клиента.
const SESSION_USER_SELECT = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  phone: true,
  role: true,
  vetApproved: true,
  clinicName: true,
  clinicAddress: true,
  city: true,
  tokenVersion: true,
} as const;

export interface SessionUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  role: 'OWNER' | 'VET' | 'ADMIN';
  vetApproved: boolean;
  clinicName: string | null;
  clinicAddress: string | null;
  city: string | null;
  tokenVersion: number;
}

export interface SessionResult {
  accessToken: string;
  user: Omit<SessionUser, 'tokenVersion'>;
  refresh: IssuedRefreshToken;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly emailService: EmailService,
    private readonly refreshTokens: RefreshTokensService,
  ) { }

  private async buildSession(
    user: SessionUser,
    refresh: IssuedRefreshToken,
  ): Promise<SessionResult> {
    const { tokenVersion, ...publicUser } = user;

    const accessToken = await this.jwt.signAsync({
      sub: user.id,
      email: user.email,
      role: user.role,
      tokenVersion,
    });

    return { accessToken, user: publicUser, refresh };
  }

  /** Нов вход: нова верига от refresh токени. */
  private async createSession(
    user: SessionUser,
    rememberMe: boolean,
  ): Promise<SessionResult> {
    const refresh = await this.refreshTokens.issue(user.id, rememberMe);
    return this.buildSession(user, refresh);
  }

  async register(dto: RegisterDto) {
    const email = dto.email.trim().toLowerCase();

    const existing = await this.prisma.user.findUnique({
      where: { email },
    });

    if (existing) {
      throw new ConflictException(
        'Вече има регистриран профил с този имейл.',
      );
    }

    const passwordHash = await hash(dto.password, 12);

    const user = await this.prisma.user.create({
      data: {
        firstName: dto.firstName.trim(),
        lastName: dto.lastName.trim(),
        email,
        passwordHash,
        phone: dto.phone?.trim() || null,
        clinicName: dto.role === 'VET' ? dto.clinicName?.trim() || null : null,
        clinicAddress:
          dto.role === 'VET' ? dto.clinicAddress?.trim() || null : null,
        city: dto.role === 'VET' ? dto.city?.trim() || null : null,
        role: dto.role,
        vetApproved: false,
      },
      select: SESSION_USER_SELECT,
    });

    return this.createSession(user, true);
  }

  async login(dto: LoginDto) {
    const email = dto.email.trim().toLowerCase();
    const now = new Date();

    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      throw new UnauthorizedException('Невалиден имейл или парола.');
    }

    // Докато профилът е заключен, не проверяваме паролата изобщо –
    // иначе заключването няма смисъл.
    if (user.lockedUntil && user.lockedUntil > now) {
      throw this.createLockedException(user.lockedUntil, now);
    }

    const isPasswordValid = await compare(dto.password, user.passwordHash);

    if (!isPasswordValid) {
      // Хвърля 429, ако това е последният позволен опит.
      await this.registerFailedLogin(user, now);
      throw new UnauthorizedException('Невалиден имейл или парола.');
    }

    if (user.failedLoginAttempts > 0 || user.lockedUntil) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: 0,
          lastFailedLoginAt: null,
          lockedUntil: null,
        },
      });
    }

    await this.refreshTokens.cleanupForUser(user.id);

    // Изброяваме полетата изрично, за да не изтече passwordHash към клиента.
    return this.createSession(
      {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        phone: user.phone,
        role: user.role,
        vetApproved: user.vetApproved,
        clinicName: user.clinicName,
        clinicAddress: user.clinicAddress,
        city: user.city,
        tokenVersion: user.tokenVersion,
      },
      dto.rememberMe ?? true,
    );
  }

  async refresh(refreshToken: string | null) {
    if (!refreshToken) {
      throw new UnauthorizedException('Сесията е изтекла. Моля, влез отново.');
    }

    const { userId, refresh } = await this.refreshTokens.rotate(refreshToken);

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: SESSION_USER_SELECT,
    });

    if (!user) {
      throw new UnauthorizedException('Сесията е изтекла. Моля, влез отново.');
    }

    return this.buildSession(user, refresh);
  }

  async logout(refreshToken: string | null) {
    if (refreshToken) {
      await this.refreshTokens.revokeByToken(refreshToken);
    }
  }

  private async registerFailedLogin(
    user: {
      id: string;
      lastFailedLoginAt: Date | null;
    },
    now: Date,
  ) {
    // Стари грешни опити (извън 15-минутния прозорец) не се броят.
    const windowStart = new Date(now.getTime() - FAILED_LOGIN_WINDOW_MS);
    const isInsideWindow =
      user.lastFailedLoginAt !== null && user.lastFailedLoginAt > windowStart;

    // increment е атомарен – паралелни заявки не могат да "изгубят" опит.
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: isInsideWindow ? { increment: 1 } : 1,
        lastFailedLoginAt: now,
      },
      select: { failedLoginAttempts: true },
    });

    if (updated.failedLoginAttempts >= MAX_FAILED_LOGIN_ATTEMPTS) {
      const lockedUntil = new Date(now.getTime() + LOCKOUT_DURATION_MS);

      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          lockedUntil,
          failedLoginAttempts: 0,
          lastFailedLoginAt: null,
        },
      });

      throw this.createLockedException(lockedUntil, now);
    }
  }

  private createLockedException(lockedUntil: Date, now: Date) {
    const minutesLeft = Math.max(
      1,
      Math.ceil((lockedUntil.getTime() - now.getTime()) / 60_000),
    );

    return new HttpException(
      `Твърде много неуспешни опити за вход. Опитай отново след ${minutesLeft} мин. или възстанови паролата си.`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  async getCurrentUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        role: true,
        vetApproved: true,
        clinicName: true,
        clinicAddress: true,
        city: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException('Потребителят не е намерен.');
    }

    return user;
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const email = dto.email.trim().toLowerCase();

    const existing = await this.prisma.user.findFirst({
      where: {
        email,
        NOT: { id: userId },
      },
    });

    if (existing) {
      throw new ConflictException(
        'Този имейл вече е използван от друг профил.',
      );
    }

    const currentUser = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });

    if (!currentUser) {
      throw new UnauthorizedException('Потребителят не е намерен.');
    }

    return this.prisma.user.update({
      where: { id: userId },
      data: {
        firstName: dto.firstName.trim(),
        lastName: dto.lastName.trim(),
        email,
        phone: dto.phone?.trim() || null,
        clinicName:
          currentUser.role === 'VET' ? dto.clinicName?.trim() || null : null,
        clinicAddress:
          currentUser.role === 'VET'
            ? dto.clinicAddress?.trim() || null
            : null,
        city: currentUser.role === 'VET' ? dto.city?.trim() || null : null,
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        role: true,
        vetApproved: true,
        clinicName: true,
        clinicAddress: true,
        city: true,
      },
    });
  }

  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
    currentRefreshToken: string | null,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('Потребителят не е намерен.');
    }

    const isCurrentPasswordValid = await compare(
      dto.currentPassword,
      user.passwordHash,
    );

    if (!isCurrentPasswordValid) {
      throw new BadRequestException('Текущата парола е неправилна.');
    }

    if (dto.currentPassword === dto.newPassword) {
      throw new ConflictException(
        'Новата парола трябва да бъде различна от текущата.',
      );
    }

    // Запазваме избора "Запомни ме" на текущото устройство.
    const currentRememberMe = currentRefreshToken
      ? await this.refreshTokens.findRememberMe(currentRefreshToken)
      : null;

    const newPasswordHash = await hash(dto.newPassword, 12);

    const updatedUser = await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: newPasswordHash,
        tokenVersion: { increment: 1 },
      },
      select: SESSION_USER_SELECT,
    });

    // Излизаме от всички устройства и даваме нова сесия само на текущото.
    await this.refreshTokens.revokeAllForUser(userId);

    return this.createSession(updatedUser, currentRememberMe ?? true);
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const email = dto.email.trim().toLowerCase();

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true },
    });

    if (!user) {
      return FORGOT_PASSWORD_RESPONSE;
    }

    const now = new Date();

    // Не повече от 3 писма на час към един имейл. Отговорът е същият,
    // за да не се издава дали лимитът е достигнат (и дали профилът съществува).
    const recentRequests = await this.prisma.passwordResetToken.count({
      where: {
        userId: user.id,
        createdAt: {
          gte: new Date(now.getTime() - RESET_REQUEST_WINDOW_MS),
        },
      },
    });

    if (recentRequests >= MAX_RESET_REQUESTS_PER_WINDOW) {
      return FORGOT_PASSWORD_RESPONSE;
    }

    const rawToken = randomBytes(32).toString('hex');

    const tokenHash = createHash('sha256')
      .update(rawToken)
      .digest('hex');

    const expiresAt = new Date(now.getTime() + 30 * 60 * 1000);

    // Обезсилваме предишните неизползвани токени.
    await this.prisma.passwordResetToken.updateMany({
      where: {
        userId: user.id,
        usedAt: null,
      },
      data: {
        usedAt: now,
      },
    });

    await this.prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });

    try {
      await this.emailService.sendPasswordResetEmail(
        user.email,
        rawToken,
      );
    } catch {
      // Не разкриваме дали имейлът принадлежи на регистриран профил.
    }

    return FORGOT_PASSWORD_RESPONSE;
  }

  async resetPassword(dto: ResetPasswordDto) {
    const tokenHash = createHash('sha256')
      .update(dto.token)
      .digest('hex');

    const now = new Date();

    const resetToken = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
    });

    if (
      !resetToken ||
      resetToken.usedAt ||
      resetToken.expiresAt <= now
    ) {
      throw new BadRequestException(
        'Линкът за възстановяване е невалиден или е изтекъл.',
      );
    }

    const newPasswordHash = await hash(dto.password, 12);

    await this.prisma.$transaction(async (tx) => {
      const claimedToken = await tx.passwordResetToken.updateMany({
        where: {
          id: resetToken.id,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: {
          usedAt: now,
        },
      });

      if (claimedToken.count !== 1) {
        throw new BadRequestException(
          'Линкът за възстановяване е невалиден или е изтекъл.',
        );
      }

      await tx.user.update({
        where: { id: resetToken.userId },
        data: {
          passwordHash: newPasswordHash,
          tokenVersion: { increment: 1 },
          // Човекът е доказал, че имейлът е негов – отключваме профила.
          failedLoginAttempts: 0,
          lastFailedLoginAt: null,
          lockedUntil: null,
        },
      });

      // Излизаме от всички устройства – старата парола може да е изтекла.
      await tx.refreshToken.updateMany({
        where: {
          userId: resetToken.userId,
          revokedAt: null,
        },
        data: {
          revokedAt: now,
        },
      });

      await tx.passwordResetToken.updateMany({
        where: {
          userId: resetToken.userId,
          usedAt: null,
        },
        data: {
          usedAt: now,
        },
      });
    });

    return {
      message: 'Паролата е променена успешно. Можеш да влезеш в профила си.',
    };
  }
}