import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

import { PrismaService } from '../prisma/prisma.service.js';
import { CreateDocumentDto } from './dto/create-document.dto.js';
import { UpdateDocumentDto } from './dto/update-document.dto.js';
import {
  AllowedDocumentType,
  DOCUMENT_URL_TTL_SECONDS,
  EXTENSION_BY_TYPE,
  MAX_DOCUMENTS_PER_ANIMAL,
} from './documents.constants.js';

const DOCUMENT_SELECT = {
  id: true,
  category: true,
  title: true,
  originalFileName: true,
  mimeType: true,
  sizeBytes: true,
  documentDate: true,
  createdAt: true,
} as const;

/**
 * Разпознава типа по първите байтове на файла, а не по разширението
 * или по типа, който браузърът е изпратил.
 */
function detectFileType(buffer: Buffer): AllowedDocumentType | null {
  if (buffer.length < 12) return null;

  // %PDF
  if (buffer.subarray(0, 4).toString('ascii') === '%PDF') {
    return 'application/pdf';
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.subarray(0, 8).equals(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    )
  ) {
    return 'image/png';
  }

  // WEBP: "RIFF" .... "WEBP"
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);
  private readonly supabase: SupabaseClient;
  private readonly bucket: string;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService,
  ) {
    const supabaseUrl = configService.get<string>('SUPABASE_URL');
    const serviceRoleKey = configService.get<string>('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !serviceRoleKey) {
      throw new Error('Supabase Storage configuration is missing.');
    }

    this.supabase = createClient(supabaseUrl, serviceRoleKey);
    this.bucket =
      configService.get<string>('SUPABASE_DOCUMENTS_BUCKET') ?? 'animal-documents';
  }

  async findAll(userId: string, animalId: string) {
    await this.assertOwner(userId, animalId);

    return this.prisma.animalDocument.findMany({
      where: { animalId },
      select: DOCUMENT_SELECT,
      orderBy: [
        { documentDate: { sort: 'desc', nulls: 'last' } },
        { createdAt: 'desc' },
      ],
    });
  }

  async upload(
    userId: string,
    animalId: string,
    file: Express.Multer.File | undefined,
    dto: CreateDocumentDto,
  ) {
    await this.assertOwner(userId, animalId);

    if (!file) {
      throw new BadRequestException('Избери файл за качване.');
    }

    const mimeType = detectFileType(file.buffer);

    if (!mimeType) {
      throw new BadRequestException(
        'Позволени са само PDF, JPG, PNG и WEBP файлове.',
      );
    }

    const count = await this.prisma.animalDocument.count({ where: { animalId } });

    if (count >= MAX_DOCUMENTS_PER_ANIMAL) {
      throw new ConflictException(
        `Достигнат е лимитът от ${MAX_DOCUMENTS_PER_ANIMAL} документа за този любимец. Изтрий някой стар, за да качиш нов.`,
      );
    }

    // Случайно име – оригиналното се пази само в базата.
    const storagePath = `${animalId}/${randomUUID()}.${EXTENSION_BY_TYPE[mimeType]}`;

    const { error } = await this.supabase.storage
      .from(this.bucket)
      .upload(storagePath, file.buffer, {
        contentType: mimeType,
        upsert: false,
      });

    if (error) {
      this.logger.error(`Upload failed: ${error.message}`);
      throw new InternalServerErrorException('Неуспешно качване на документа.');
    }

    try {
      return await this.prisma.animalDocument.create({
        data: {
          animalId,
          uploadedById: userId,
          category: dto.category,
          title: dto.title,
          originalFileName: this.decodeFileName(file.originalname),
          mimeType,
          sizeBytes: file.size,
          storagePath,
          documentDate: dto.documentDate ? new Date(dto.documentDate) : null,
        },
        select: DOCUMENT_SELECT,
      });
    } catch (error) {
      // Записът в базата се провали – махаме качения файл.
      await this.deleteFiles([storagePath]);
      throw error;
    }
  }

  async getUrl(userId: string, animalId: string, documentId: string) {
    await this.assertOwner(userId, animalId);

    const document = await this.findDocument(animalId, documentId);

    const { data, error } = await this.supabase.storage
      .from(this.bucket)
      .createSignedUrl(document.storagePath, DOCUMENT_URL_TTL_SECONDS);

    if (error || !data?.signedUrl) {
      throw new InternalServerErrorException('Документът не може да бъде отворен.');
    }

    return { url: data.signedUrl };
  }

  async update(
    userId: string,
    animalId: string,
    documentId: string,
    dto: UpdateDocumentDto,
  ) {
    await this.assertOwner(userId, animalId);
    await this.findDocument(animalId, documentId);

    return this.prisma.animalDocument.update({
      where: { id: documentId },
      data: {
        ...(dto.title !== undefined && { title: dto.title }),
        ...(dto.category !== undefined && { category: dto.category }),
        ...(dto.documentDate !== undefined && {
          documentDate: dto.documentDate ? new Date(dto.documentDate) : null,
        }),
      },
      select: DOCUMENT_SELECT,
    });
  }

  async remove(userId: string, animalId: string, documentId: string) {
    await this.assertOwner(userId, animalId);

    const document = await this.findDocument(animalId, documentId);

    await this.prisma.animalDocument.delete({ where: { id: document.id } });
    await this.deleteFiles([document.storagePath]);

    return { message: 'Документът е изтрит.' };
  }

  /** Пътищата на всички документи на животно – за изтриване заедно с него. */
  async getStoragePaths(animalId: string): Promise<string[]> {
    const documents = await this.prisma.animalDocument.findMany({
      where: { animalId },
      select: { storagePath: true },
    });

    return documents.map((document) => document.storagePath);
  }

  /** Изтрива файлове от storage. Грешка не проваля операцията – само се записва в лога. */
  async deleteFiles(paths: string[]): Promise<void> {
    if (paths.length === 0) return;

    const { error } = await this.supabase.storage.from(this.bucket).remove(paths);

    if (error) {
      this.logger.warn(`Could not delete ${paths.length} file(s): ${error.message}`);
    }
  }

  private async assertOwner(userId: string, animalId: string): Promise<void> {
    const ownership = await this.prisma.animalOwner.findFirst({
      where: { animalId, userId },
      select: { id: true },
    });

    if (!ownership) {
      throw new NotFoundException('Животното не е намерено.');
    }
  }

  private async findDocument(animalId: string, documentId: string) {
    const document = await this.prisma.animalDocument.findFirst({
      where: { id: documentId, animalId },
      select: { id: true, storagePath: true },
    });

    if (!document) {
      throw new NotFoundException('Документът не е намерен.');
    }

    return document;
  }

  /**
   * Multer чете имената на файловете като latin1, затова кирилица идва
   * като "Ð¿Ð°Ñ...". Връщаме я в UTF-8.
   */
  private decodeFileName(name: string): string {
    try {
      return Buffer.from(name, 'latin1').toString('utf8').slice(0, 255);
    } catch {
      return name.slice(0, 255);
    }
  }
}