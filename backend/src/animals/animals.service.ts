import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { randomBytes } from 'node:crypto';
import { SupabaseStorageService } from './supabase-storage.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { CreateAnimalDto } from './dto/create-animal.dto.js';
import { UpdateAnimalDto } from './dto/update-animal.dto.js';
import { MAX_ANIMAL_AGE_YEARS } from './animal.constants.js';

function generatePetId(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(8);

  const code = Array.from(
    bytes,
    (byte) => alphabet[byte % alphabet.length],
  ).join('');

  return `PET-${code}`;
}

@Injectable()
export class AnimalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: SupabaseStorageService,
    private readonly documentsService: DocumentsService,
  ) { }

  async findAll(userId: string) {
    return this.prisma.animal.findMany({
      where: {
        owners: {
          some: {
            userId,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  async searchForVet(vetUserId: string, query: string) {
    const searchValue = query.trim();

    if (!searchValue) {
      throw new NotFoundException('Въведи Pet ID или номер на микрочип.');
    }

    // Проверяваме актуалната роля и одобрението директно в базата.
    const vet = await this.prisma.user.findUnique({
      where: { id: vetUserId },
      select: {
        role: true,
        vetApproved: true,
      },
    });

    if (!vet || vet.role !== 'VET' || !vet.vetApproved) {
      throw new ForbiddenException(
        'Достъпът е разрешен само за одобрени ветеринарни лекари.',
      );
    }

    // Търсим само едно животно по точен Pet ID или микрочип.
    const animal = await this.prisma.animal.findFirst({
      where: {
        OR: [
          // Pet ID се генерира с главни букви – приемаме и малки.
          { petId: searchValue.toUpperCase() },
          // Микрочипът се пази без интервали.
          { microchipId: searchValue.replace(/\s+/g, '') },
        ],
      },
      select: {
        id: true,
        petId: true,
        name: true,
        species: true,
        breed: true,
        sex: true,
        dateOfBirth: true,
        microchipId: true,
        photoPath: true,
        createdAt: true,
      },
    });

    if (!animal) {
      console.log('Animal not found for:', searchValue);
      throw new NotFoundException(
        'Не е намерено животно с този Pet ID или микрочип.',
      );
    }

    return animal;
  }

  async create(userId: string, dto: CreateAnimalDto) {
    const dateOfBirth = this.parseDateOfBirth(dto.dateOfBirth);

    // Pet ID е случаен; при (практически невъзможно) съвпадение опитваме с нов.
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.prisma.animal.create({
          data: {
            petId: generatePetId(),
            name: dto.name,
            species: dto.species,
            breed: dto.breed ?? null,
            sex: dto.sex ?? null,
            dateOfBirth,
            microchipId: dto.microchipId ?? null,
            notes: dto.notes ?? null,
            owners: {
              create: {
                user: {
                  connect: { id: userId },
                },
                isPrimary: true,
              },
            },
          },
        });
      } catch (error) {
        if (this.isUniqueViolation(error, 'petId') && attempt < 3) {
          continue;
        }

        this.rethrowMicrochipConflict(error);
      }
    }
  }

  async findOne(userId: string, animalId: string) {
    const animal = await this.prisma.animal.findFirst({
      where: {
        id: animalId,
        owners: {
          some: {
            userId,
          },
        },
      },
    });

    if (!animal) {
      throw new NotFoundException('Животното не е намерено.');
    }

    return animal;
  }

  async update(userId: string, animalId: string, dto: UpdateAnimalDto) {
    // Проверяваме дали животното принадлежи на потребителя.
    await this.findOne(userId, animalId);

    // undefined = не се променя; null = изчиства полето.
    const data: Prisma.AnimalUpdateInput = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.species !== undefined && { species: dto.species }),
      ...(dto.breed !== undefined && { breed: dto.breed }),
      ...(dto.sex !== undefined && { sex: dto.sex }),
      ...(dto.dateOfBirth !== undefined && {
        dateOfBirth: this.parseDateOfBirth(dto.dateOfBirth),
      }),
      ...(dto.microchipId !== undefined && { microchipId: dto.microchipId }),
      ...(dto.notes !== undefined && { notes: dto.notes }),
    };

    try {
      return await this.prisma.animal.update({
        where: { id: animalId },
        data,
      });
    } catch (error) {
      this.rethrowMicrochipConflict(error);
    }
  }

  /**
   * "YYYY-MM-DD" → Date. Не може да е в бъдещето
   * или преди повече от MAX_ANIMAL_AGE_YEARS години.
   */
  private parseDateOfBirth(value: string | null | undefined): Date | null {
    if (!value) return null;

    const day = value.slice(0, 10);
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Sofia',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

    if (day > today) {
      throw new BadRequestException(
        'Датата на раждане не може да е в бъдещето.',
      );
    }

    const earliest = `${Number(today.slice(0, 4)) - MAX_ANIMAL_AGE_YEARS}${today.slice(4)}`;

    if (day < earliest) {
      throw new BadRequestException(
        `Датата на раждане не може да е преди повече от ${MAX_ANIMAL_AGE_YEARS} години.`,
      );
    }

    return new Date(`${day}T00:00:00.000Z`);
  }

  /** Уникалният микрочип вече е зает – връщаме 409 с указания вместо 500. */
  private rethrowMicrochipConflict(error: unknown): never {
    // Единствените уникални полета, които потребителят задава, са микрочипът
    // (petId се генерира и се обработва отделно в create).
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002' &&
      !this.isUniqueViolation(error, 'petId')
    ) {
      throw new ConflictException(this.getMicrochipConflictMessage());
    }

    throw error;
  }

  private isUniqueViolation(error: unknown, field: string): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002' &&
      // target е списък с полета или име на индекса – зависи от версията на Prisma.
      JSON.stringify(error.meta?.target ?? '').includes(field)
    );
  }

  private getMicrochipConflictMessage(): string {
    const email = process.env.SUPPORT_EMAIL?.trim();
    const contact = email
      ? `пиши ни на ${email}`
      : 'свържи се с администратора на платформата';

    return (
      'Този номер на микрочип вече е регистриран към друго животно. ' +
      `Ако животното е твое, ${contact} и посочи номера на микрочипа ` +
      'и Pet ID на твоя любимец. Ще проверим и ще освободим номера.'
    );
  }

  async uploadPhoto(
    userId: string,
    animalId: string,
    file: Express.Multer.File,
  ) {
    // Проверяваме дали животното принадлежи на потребителя.
    const animal = await this.findOne(userId, animalId);

    const newPhotoPath = await this.storageService.uploadAnimalPhoto(
      userId,
      animalId,
      file,
    );

    try {
      const updatedAnimal = await this.prisma.animal.update({
        where: { id: animalId },
        data: {
          photoPath: newPhotoPath,
        },
      });

      // Изтриваме старата снимка едва след успешния запис на новата.
      if (animal.photoPath) {
        try {
          await this.storageService.deletePhoto(animal.photoPath);
        } catch {
          // Не проваляме успешната подмяна заради стара снимка,
          // която не е могла да бъде изтрита.
        }
      }

      return {
        id: updatedAnimal.id,
        photoPath: updatedAnimal.photoPath,
      };
    } catch (error) {
      // Ако записът в базата се провали, премахваме новия файл.
      try {
        await this.storageService.deletePhoto(newPhotoPath);
      } catch {
        // Оставяме основната грешка непроменена.
      }

      throw error;
    }
  }

  async getPhotoUrl(userId: string, animalId: string) {
    const animal = await this.findOne(userId, animalId);

    if (!animal.photoPath) {
      throw new NotFoundException('Животното няма качена снимка.');
    }

    const photoUrl = await this.storageService.createSignedUrl(
      animal.photoPath,
    );

    return { photoUrl };
  }

  async getPhotoUrlForVet(vetUserId: string, animalId: string) {
    const vet = await this.prisma.user.findUnique({
      where: { id: vetUserId },
      select: {
        role: true,
        vetApproved: true,
      },
    });

    if (!vet || vet.role !== 'VET' || !vet.vetApproved) {
      throw new ForbiddenException(
        'Достъпът е разрешен само за одобрени ветеринарни лекари.',
      );
    }

    const animal = await this.prisma.animal.findUnique({
      where: { id: animalId },
      select: {
        id: true,
        photoPath: true,
      },
    });

    if (!animal) {
      throw new NotFoundException('Животното не е намерено.');
    }

    if (!animal.photoPath) {
      throw new NotFoundException('Животното няма качена снимка.');
    }

    const photoUrl = await this.storageService.createSignedUrl(
      animal.photoPath,
    );

    return { photoUrl };
  }

  async remove(userId: string, animalId: string) {
    // Пътищата трябват преди изтриването – после редовете в базата ги няма.
    const documentPaths = await this.documentsService.getStoragePaths(animalId);

    const deleted = await this.prisma.$transaction(async (tx) => {
      const animal = await tx.animal.findFirst({
        where: {
          id: animalId,
          owners: {
            some: {
              userId,
            },
          },
        },
        select: {
          id: true,
        },
      });

      if (!animal) {
        throw new NotFoundException('Животното не е намерено.');
      }

      const medicalRecords = await tx.medicalRecord.findMany({
        where: {
          animalId,
        },
        select: {
          id: true,
          createdById: true,
          createdBy: {
            select: {
              role: true,
            },
          },
        },
      });

      const hasProtectedRecords = medicalRecords.some(
        (record) =>
          record.createdById !== userId ||
          record.createdBy.role !== 'OWNER',
      );

      if (hasProtectedRecords) {
        throw new ConflictException(
          'Животното не може да бъде изтрито, защото има медицински записи, създадени от ветеринар или друг потребител.',
        );
      }

      const recordIds = medicalRecords.map((record) => record.id);

      if (recordIds.length > 0) {
        await tx.examination.deleteMany({
          where: {
            medicalRecordId: { in: recordIds },
          },
        });

        await tx.vaccination.deleteMany({
          where: {
            medicalRecordId: { in: recordIds },
          },
        });

        await tx.labResult.deleteMany({
          where: {
            medicalRecordId: { in: recordIds },
          },
        });

        await tx.medicalRecord.deleteMany({
          where: {
            animalId,
            createdById: userId,
          },
        });
      }

      return tx.animal.delete({
        where: {
          id: animalId,
        },
      });
    });

    // Файловете се трият едва след успешното изтриване в базата.
    // Грешка тук не връща изтриването назад – само остава файл без запис.
    await this.documentsService.deleteFiles(documentPaths);

    if (deleted.photoPath) {
      try {
        await this.storageService.deletePhoto(deleted.photoPath);
      } catch {
        // Снимката остава в storage, но животното вече е изтрито.
      }
    }

    return deleted;
  }

}
