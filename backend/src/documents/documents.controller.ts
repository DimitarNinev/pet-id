import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Request } from 'express';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { DocumentsService } from './documents.service.js';
import { CreateDocumentDto } from './dto/create-document.dto.js';
import { UpdateDocumentDto } from './dto/update-document.dto.js';
import {
  ALLOWED_DOCUMENT_TYPES,
  MAX_DOCUMENT_SIZE_BYTES,
} from './documents.constants.js';

interface AuthenticatedRequest extends Request {
  user: {
    sub: string;
    email: string;
    role: 'OWNER' | 'VET' | 'ADMIN';
  };
}

@Controller('api/v1/animals/:animalId/documents')
@UseGuards(JwtAuthGuard)
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) { }

  @Get()
  findAll(
    @Req() request: AuthenticatedRequest,
    @Param('animalId') animalId: string,
  ) {
    return this.documentsService.findAll(request.user.sub, animalId);
  }

  @Post()
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: {
        fileSize: MAX_DOCUMENT_SIZE_BYTES,
        files: 1,
      },
      // Първа, бърза проверка по типа от браузъра.
      // Истинската проверка по съдържанието е в услугата.
      fileFilter: (_request, file, callback) => {
        if (!(ALLOWED_DOCUMENT_TYPES as readonly string[]).includes(file.mimetype)) {
          callback(
            new BadRequestException('Позволени са само PDF, JPG, PNG и WEBP файлове.'),
            false,
          );
          return;
        }

        callback(null, true);
      },
    }),
  )
  upload(
    @Req() request: AuthenticatedRequest,
    @Param('animalId') animalId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: CreateDocumentDto,
  ) {
    return this.documentsService.upload(request.user.sub, animalId, file, dto);
  }

  @Get(':documentId/url')
  getUrl(
    @Req() request: AuthenticatedRequest,
    @Param('animalId') animalId: string,
    @Param('documentId') documentId: string,
  ) {
    return this.documentsService.getUrl(request.user.sub, animalId, documentId);
  }

  @Patch(':documentId')
  update(
    @Req() request: AuthenticatedRequest,
    @Param('animalId') animalId: string,
    @Param('documentId') documentId: string,
    @Body() dto: UpdateDocumentDto,
  ) {
    return this.documentsService.update(request.user.sub, animalId, documentId, dto);
  }

  @Delete(':documentId')
  remove(
    @Req() request: AuthenticatedRequest,
    @Param('animalId') animalId: string,
    @Param('documentId') documentId: string,
  ) {
    return this.documentsService.remove(request.user.sub, animalId, documentId);
  }
}