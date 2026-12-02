import {
  Body,
  Controller,
  Post,
  Get,
  Patch,
  Req,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { Throttle, hours, minutes } from '@nestjs/throttler';
import type { Request, Response } from 'express';

import { AuthService, type SessionResult } from './auth.service.js';
import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { UpdateProfileDto } from './dto/update-profile.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import {
  clearRefreshCookie,
  readRefreshCookie,
  setRefreshCookie,
} from './refresh-cookie.js';

interface AuthenticatedRequest extends Request {
  user: {
    sub: string;
    email: string;
    role: 'OWNER' | 'VET' | 'ADMIN';
    tokenVersion: number;
  };
}

@Controller('api/v1/auth')
export class AuthController {
  constructor(private readonly authService: AuthService) { }

  /** Слага refresh токена в cookie и връща на клиента само access token и user. */
  private sendSession(response: Response, session: SessionResult) {
    setRefreshCookie(response, session.refresh);
    return { accessToken: session.accessToken, user: session.user };
  }

  // 5 регистрации на час от един IP – спира масово създаване на профили.
  @Throttle({ default: { limit: 5, ttl: hours(1) } })
  @Post('register')
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.sendSession(response, await this.authService.register(dto));
  }

  // 10 опита на минута от един IP. Заключването по акаунт е в AuthService.
  @Throttle({ default: { limit: 10, ttl: minutes(1) } })
  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.sendSession(response, await this.authService.login(dto));
  }

  @Throttle({ default: { limit: 30, ttl: minutes(1) } })
  @HttpCode(HttpStatus.OK)
  @Post('refresh')
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    try {
      const session = await this.authService.refresh(
        readRefreshCookie(request),
      );
      return this.sendSession(response, session);
    } catch (error) {
      // Чистим cookie-то само при невалидна сесия, не при временна грешка.
      if (error instanceof UnauthorizedException) {
        clearRefreshCookie(response);
      }
      throw error;
    }
  }

  @HttpCode(HttpStatus.OK)
  @Post('logout')
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.authService.logout(readRefreshCookie(request));
    clearRefreshCookie(response);
    return { message: 'Излезе успешно.' };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  getMe(@Req() request: AuthenticatedRequest) {
    return this.authService.getCurrentUser(request.user.sub);
  }

  @Patch('profile')
  @UseGuards(JwtAuthGuard)
  updateProfile(
    @Req() request: AuthenticatedRequest,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.authService.updateProfile(request.user.sub, dto);
  }

  // Изисква текущата парола – ограничаваме налучкването ѝ с откраднат токен.
  @Throttle({ default: { limit: 5, ttl: minutes(15) } })
  @Patch('change-password')
  @UseGuards(JwtAuthGuard)
  async changePassword(
    @Req() request: AuthenticatedRequest,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const session = await this.authService.changePassword(
      request.user.sub,
      dto,
      readRefreshCookie(request),
    );
    return this.sendSession(response, session);
  }

  // 5 заявки на 15 минути от един IP. Лимитът по имейл е в AuthService.
  @Throttle({ default: { limit: 5, ttl: minutes(15) } })
  @Post('forgot-password')
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @Throttle({ default: { limit: 10, ttl: minutes(15) } })
  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }
}