import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Req,
  UseGuards,
  Delete,
  Param,
} from '@nestjs/common';
import type { Request } from 'express';
import { RemindersService } from './reminders.service.js';
import { CreateReminderDto } from './dto/create-reminder.dto.js';
import { UpdateReminderDto } from './dto/update-reminder.dto.js';
import { CloseMedicalReminderDto } from './dto/close-medical-reminder.dto.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';

interface AuthenticatedRequest extends Request {
  user: {
    sub: string;
    email: string;
    role: 'OWNER' | 'VET' | 'ADMIN';
  };
}

@Controller('api/v1/reminders')
@UseGuards(JwtAuthGuard)
export class RemindersController {
  constructor(
    private readonly remindersService: RemindersService,
  ) { }

  @Get()
  findAll(@Req() request: AuthenticatedRequest) {
    return this.remindersService.findAll(request.user.sub);
  }

  @Get(':id')
  findOne(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.remindersService.findOne(request.user.sub, id);
  }

  @Post()
  create(
    @Body() dto: CreateReminderDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.remindersService.create(
      request.user.sub,
      dto,
    );
  }

  @Patch(':id')
  update(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateReminderDto,
  ) {
    return this.remindersService.update(request.user.sub, id, dto);
  }

  @Patch(':id/complete')
  complete(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.remindersService.complete(request.user.sub, id);
  }

  @Patch(':id/reopen')
  reopen(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.remindersService.reopen(request.user.sub, id);
  }

  @Patch('medical/:kind/:id/complete')
  completeMedical(
    @Req() request: AuthenticatedRequest,
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Body() dto: CloseMedicalReminderDto,
  ) {
    return this.remindersService.closeMedical(request.user.sub, kind, id, dto);
  }

  @Delete(':id')
  remove(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.remindersService.remove(request.user.sub, id);
  }
}