import { Controller, Get, Req } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { AppService } from './app.service.js';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @SkipThrottle()
  @Get('health')
  health() {
    return { status: 'ok' };
  }

  // ВРЕМЕННО: за проверка на trust proxy. Изтрий след проверката.
  @Get('api/v1/debug/ip')
  debugIp(@Req() request: Request) {
    return {
      ip: request.ip,
      ips: request.ips,
      forwardedFor: request.headers['x-forwarded-for'] ?? null,
    };
  }
}