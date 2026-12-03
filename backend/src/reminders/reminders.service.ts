import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ReminderCloseReason } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service.js';
import { CreateReminderDto } from './dto/create-reminder.dto.js';
import { UpdateReminderDto } from './dto/update-reminder.dto.js';
import { CloseMedicalReminderDto } from './dto/close-medical-reminder.dto.js';

type DueStatus = 'UPCOMING' | 'OVERDUE';

const DAY_MS = 24 * 60 * 60 * 1000;
// Просрочено медицинско напомняне остава видимо толкова дни след датата.
const MEDICAL_REMINDER_ARCHIVE_DAYS = 30;

const PERSONAL_REMINDER_SELECT = {
  id: true,
  title: true,
  description: true,
  dueAt: true,
  status: true,
  completedAt: true,
  animal: {
    select: {
      id: true,
      name: true,
      petId: true,
    },
  },
} as const;

type PersonalReminderRecord = Prisma.ReminderGetPayload<{
  select: typeof PERSONAL_REMINDER_SELECT;
}>;

const REMINDER_CLOSURE_SELECT = {
  reminderClosedAt: true,
  reminderCloseReason: true,
  reminderCloseNote: true,
  reminderPerformedAt: true,
} as const;

const MEDICAL_ANIMAL_SELECT = {
  select: {
    animal: {
      select: {
        id: true,
        name: true,
        petId: true,
      },
    },
  },
} as const;

interface ReminderClosure {
  reminderClosedAt: Date | null;
  reminderCloseReason: ReminderCloseReason | null;
  reminderCloseNote: string | null;
  reminderPerformedAt: Date | null;
}

interface MedicalReminderState {
  status: 'UPCOMING' | 'OVERDUE' | 'COMPLETED' | 'EXPIRED';
  closedBy: 'OWNER' | 'VET' | null;
  completedAt: string | null;
  closeReason: ReminderCloseReason | null;
  closeNote: string | null;
  performedAt: string | null;
  archiveAt: string | null;
}

interface AdministeredItem {
  id: string;
  administeredAt: Date;
  createdAt: Date;
  medicalRecord: { animal: { id: string } };
}

@Injectable()
export class RemindersService {
  constructor(private readonly prisma: PrismaService) { }

  async findAll(userId: string) {
    await this.assertOwner(
      userId,
      'Напомнянията са достъпни само за собственици на животни.',
    );

    // Взимаме всички ваксинации и обезпаразитявания (не само тези със
    // следваща дата), за да разпознаем по-новите записи от същия вид.
    const [vaccinations, dewormings, personalReminders] = await Promise.all([
      this.prisma.vaccination.findMany({
        where: {
          medicalRecord: {
            is: {
              animal: {
                is: {
                  owners: {
                    some: { userId },
                  },
                },
              },
            },
          },
        },
        select: {
          id: true,
          vaccineName: true,
          administeredAt: true,
          createdAt: true,
          nextDueAt: true,
          ...REMINDER_CLOSURE_SELECT,
          medicalRecord: MEDICAL_ANIMAL_SELECT,
        },
      }),

      this.prisma.deworming.findMany({
        where: {
          medicalRecord: {
            is: {
              animal: {
                is: {
                  owners: {
                    some: { userId },
                  },
                },
              },
            },
          },
        },
        select: {
          id: true,
          productName: true,
          dewormingType: true,
          administeredAt: true,
          createdAt: true,
          nextDueAt: true,
          ...REMINDER_CLOSURE_SELECT,
          medicalRecord: MEDICAL_ANIMAL_SELECT,
        },
      }),

      this.prisma.reminder.findMany({
        where: { userId },
        select: PERSONAL_REMINDER_SELECT,
      }),
    ]);

    const today = this.getToday();

    const vaccinationReminders = vaccinations.flatMap((item) => {
      if (!item.nextDueAt) return [];

      const supersededAt = this.findSupersedingDate(
        vaccinations,
        item,
        (a, b) => this.normalize(a.vaccineName) === this.normalize(b.vaccineName),
      );

      return [{
        id: item.id,
        animalId: item.medicalRecord.animal.id,
        animalName: item.medicalRecord.animal.name,
        petId: item.medicalRecord.animal.petId,
        type: 'VACCINATION' as const,
        title: item.vaccineName,
        dueAt: item.nextDueAt.toISOString(),
        source: 'MEDICAL' as const,
        ...this.getMedicalState(item.nextDueAt, item, supersededAt, today),
      }];
    });

    const dewormingReminders = dewormings.flatMap((item) => {
      if (!item.nextDueAt) return [];

      const supersededAt = this.findSupersedingDate(
        dewormings,
        item,
        (a, b) => a.dewormingType === b.dewormingType,
      );

      return [{
        id: item.id,
        animalId: item.medicalRecord.animal.id,
        animalName: item.medicalRecord.animal.name,
        petId: item.medicalRecord.animal.petId,
        type: 'DEWORMING' as const,
        title: item.productName,
        dewormingType: item.dewormingType,
        dueAt: item.nextDueAt.toISOString(),
        source: 'MEDICAL' as const,
        ...this.getMedicalState(item.nextDueAt, item, supersededAt, today),
      }];
    });

    const personalReminderItems = personalReminders.map((item) =>
      this.toPersonalItem(item, today),
    );

    return [...vaccinationReminders, ...dewormingReminders, ...personalReminderItems]
      .sort(
        (a, b) =>
          new Date(a.dueAt).getTime() -
          new Date(b.dueAt).getTime(),
      );
  }

  async findOne(userId: string, reminderId: string) {
    await this.assertOwner(userId, 'Нямаш достъп до това напомняне.');

    const reminder = await this.findOwnReminder(userId, reminderId);
    return this.toPersonalItem(reminder, this.getToday());
  }

  async create(userId: string, dto: CreateReminderDto) {
    await this.assertOwner(
      userId,
      'Само собственици могат да създават лични напомняния.',
    );

    // Проверяваме дали животното принадлежи на потребителя.
    const animal = await this.prisma.animal.findFirst({
      where: {
        id: dto.animalId,
        owners: {
          some: { userId },
        },
      },
      select: {
        id: true,
      },
    });

    if (!animal) {
      throw new NotFoundException(
        'Животното не е намерено или нямате достъп до него.',
      );
    }

    return this.prisma.reminder.create({
      data: {
        title: dto.title,
        description: dto.description,
        dueAt: new Date(dto.dueAt),
        userId,
        animalId: animal.id,
      },
      include: {
        animal: {
          select: {
            id: true,
            name: true,
            petId: true,
          },
        },
      },
    });
  }

  async update(userId: string, reminderId: string, dto: UpdateReminderDto) {
    await this.assertOwner(userId, 'Нямаш право да редактираш напомняния.');

    const reminder = await this.findOwnReminder(userId, reminderId);

    if (reminder.status === 'COMPLETED') {
      throw new ConflictException(
        'Изпълнено напомняне не може да се редактира. Първо го върни като активно.',
      );
    }

    const updated = await this.prisma.reminder.update({
      where: { id: reminder.id },
      data: {
        ...(dto.title !== undefined && { title: dto.title.trim() }),
        ...(dto.description !== undefined && {
          description: dto.description.trim() || null,
        }),
        ...(dto.dueAt !== undefined && { dueAt: new Date(dto.dueAt) }),
      },
      select: PERSONAL_REMINDER_SELECT,
    });

    return this.toPersonalItem(updated, this.getToday());
  }

  async complete(userId: string, reminderId: string) {
    await this.assertOwner(userId, 'Нямаш право да променяш напомняния.');

    const reminder = await this.findOwnReminder(userId, reminderId);

    // Повторно натискане не е грешка – просто връщаме текущото състояние.
    if (reminder.status === 'COMPLETED') {
      return this.toPersonalItem(reminder, this.getToday());
    }

    const updated = await this.prisma.reminder.update({
      where: { id: reminder.id },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
      },
      select: PERSONAL_REMINDER_SELECT,
    });

    return this.toPersonalItem(updated, this.getToday());
  }

  async reopen(userId: string, reminderId: string) {
    await this.assertOwner(userId, 'Нямаш право да променяш напомняния.');

    const reminder = await this.findOwnReminder(userId, reminderId);

    if (reminder.status !== 'COMPLETED') {
      return this.toPersonalItem(reminder, this.getToday());
    }

    const updated = await this.prisma.reminder.update({
      where: { id: reminder.id },
      data: {
        status: 'UPCOMING',
        completedAt: null,
      },
      select: PERSONAL_REMINDER_SELECT,
    });

    return this.toPersonalItem(updated, this.getToday());
  }

  /**
   * Стопанинът отбелязва медицинско напомняне като изпълнено –
   * напр. процедурата е направена при ветеринар без достъп до платформата.
   */
  async closeMedical(
    userId: string,
    kind: string,
    id: string,
    dto: CloseMedicalReminderDto,
  ) {
    await this.assertOwner(
      userId,
      'Само собственици могат да отбелязват напомняния.',
    );

    if (kind !== 'vaccination' && kind !== 'deworming') {
      throw new NotFoundException('Напомнянето не е намерено.');
    }

    const note = dto.note?.trim() || null;

    if (dto.reason === ReminderCloseReason.OTHER && !note) {
      throw new BadRequestException(
        'Опиши причината, когато избираш „Друго“.',
      );
    }

    // Сравняваме календарни дати, за да не зависим от часовата зона.
    if (dto.performedAt.slice(0, 10) > this.getToday()) {
      throw new BadRequestException(
        'Датата на процедурата не може да е в бъдещето.',
      );
    }

    const performedAt = new Date(dto.performedAt);
    const nextDueAt = dto.nextDueAt ? new Date(dto.nextDueAt) : null;

    if (nextDueAt && nextDueAt <= performedAt) {
      throw new BadRequestException(
        'Следващата дата трябва да е след датата на процедурата.',
      );
    }

    const closure = {
      reminderClosedAt: new Date(),
      reminderClosedById: userId,
      reminderCloseReason: dto.reason,
      reminderCloseNote: note,
      reminderPerformedAt: performedAt,
    };

    let animalId: string;
    let nextReminderTitle: string;

    if (kind === 'vaccination') {
      const item = await this.prisma.vaccination.findFirst({
        where: {
          id,
          nextDueAt: { not: null },
          medicalRecord: {
            is: {
              animal: {
                is: {
                  owners: {
                    some: { userId },
                  },
                },
              },
            },
          },
        },
        select: {
          id: true,
          vaccineName: true,
          administeredAt: true,
          createdAt: true,
          reminderClosedAt: true,
          medicalRecord: { select: { animalId: true } },
        },
      });

      if (!item) {
        throw new NotFoundException('Напомнянето не е намерено.');
      }

      if (item.reminderClosedAt) {
        throw new ConflictException('Напомнянето вече е отбелязано.');
      }

      const newer = await this.prisma.vaccination.findFirst({
        where: {
          id: { not: item.id },
          OR: [
            { administeredAt: { gt: item.administeredAt } },
            { administeredAt: item.administeredAt, createdAt: { gt: item.createdAt } },
          ],
          vaccineName: { equals: item.vaccineName.trim(), mode: 'insensitive' },
          medicalRecord: { is: { animalId: item.medicalRecord.animalId } },
        },
        select: { id: true },
      });

      if (newer) {
        throw new ConflictException(
          'Напомнянето вече е затворено с нов запис от ветеринар.',
        );
      }

      const result = await this.prisma.vaccination.updateMany({
        where: { id: item.id, reminderClosedAt: null },
        data: closure,
      });

      if (result.count !== 1) {
        throw new ConflictException('Напомнянето вече е отбелязано.');
      }

      animalId = item.medicalRecord.animalId;
      nextReminderTitle = `Ваксинация: ${item.vaccineName}`;
    } else {
      const item = await this.prisma.deworming.findFirst({
        where: {
          id,
          nextDueAt: { not: null },
          medicalRecord: {
            is: {
              animal: {
                is: {
                  owners: {
                    some: { userId },
                  },
                },
              },
            },
          },
        },
        select: {
          id: true,
          productName: true,
          dewormingType: true,
          administeredAt: true,
          createdAt: true,
          reminderClosedAt: true,
          medicalRecord: { select: { animalId: true } },
        },
      });

      if (!item) {
        throw new NotFoundException('Напомнянето не е намерено.');
      }

      if (item.reminderClosedAt) {
        throw new ConflictException('Напомнянето вече е отбелязано.');
      }

      const newer = await this.prisma.deworming.findFirst({
        where: {
          id: { not: item.id },
          OR: [
            { administeredAt: { gt: item.administeredAt } },
            { administeredAt: item.administeredAt, createdAt: { gt: item.createdAt } },
          ],
          dewormingType: item.dewormingType,
          medicalRecord: { is: { animalId: item.medicalRecord.animalId } },
        },
        select: { id: true },
      });

      if (newer) {
        throw new ConflictException(
          'Напомнянето вече е затворено с нов запис от ветеринар.',
        );
      }

      const result = await this.prisma.deworming.updateMany({
        where: { id: item.id, reminderClosedAt: null },
        data: closure,
      });

      if (result.count !== 1) {
        throw new ConflictException('Напомнянето вече е отбелязано.');
      }

      animalId = item.medicalRecord.animalId;
      nextReminderTitle = `${item.dewormingType === 'INTERNAL' ? 'Вътрешно' : 'Външно'} обезпаразитяване: ${item.productName}`;
    }

    if (nextDueAt) {
      await this.prisma.reminder.create({
        data: {
          userId,
          animalId,
          title: nextReminderTitle.slice(0, 120),
          description:
            'Създадено при отбелязване на медицинско напомняне като изпълнено.',
          dueAt: nextDueAt,
        },
      });
    }

    return { message: 'Напомнянето е отбелязано като изпълнено.' };
  }

  async remove(userId: string, reminderId: string) {
    await this.assertOwner(userId, 'Нямаш право да изтриваш лични напомняния.');

    const result = await this.prisma.reminder.deleteMany({
      where: {
        id: reminderId,
        userId,
      },
    });

    if (result.count === 0) {
      throw new NotFoundException('Личното напомняне не е намерено.');
    }

    return {
      message: 'Напомнянето беше изтрито успешно.',
    };
  }

  private async assertOwner(userId: string, message: string): Promise<void> {
    // Проверяваме актуалната роля в базата, не тази от токена.
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });

    if (!user || user.role !== 'OWNER') {
      throw new ForbiddenException(message);
    }
  }

  private async findOwnReminder(
    userId: string,
    reminderId: string,
  ): Promise<PersonalReminderRecord> {
    const reminder = await this.prisma.reminder.findFirst({
      where: { id: reminderId, userId },
      select: PERSONAL_REMINDER_SELECT,
    });

    if (!reminder) {
      throw new NotFoundException('Личното напомняне не е намерено.');
    }

    return reminder;
  }

  private toPersonalItem(item: PersonalReminderRecord, today: string) {
    // "Просрочено" не се пази в базата – изчислява се от датата.
    const status =
      item.status === 'UPCOMING'
        ? this.getStatus(item.dueAt, today)
        : item.status;

    return {
      id: item.id,
      animalId: item.animal.id,
      animalName: item.animal.name,
      petId: item.animal.petId,
      source: 'PERSONAL' as const,
      type: 'PERSONAL' as const,
      title: item.title,
      description: item.description,
      dueAt: item.dueAt.toISOString(),
      status,
      completedAt: item.completedAt?.toISOString() ?? null,
    };
  }

  /**
   * Състояние на медицинско напомняне, по приоритет:
   * отбелязано от стопанина → затворено с по-нов запис → изтекло → активно.
   */
  private getMedicalState(
    dueAt: Date,
    closure: ReminderClosure,
    supersededAt: Date | null,
    today: string,
  ): MedicalReminderState {
    if (closure.reminderClosedAt) {
      return {
        status: 'COMPLETED',
        closedBy: 'OWNER',
        completedAt: closure.reminderClosedAt.toISOString(),
        closeReason: closure.reminderCloseReason,
        closeNote: closure.reminderCloseNote,
        performedAt: closure.reminderPerformedAt?.toISOString() ?? null,
        archiveAt: null,
      };
    }

    if (supersededAt) {
      return {
        status: 'COMPLETED',
        closedBy: 'VET',
        completedAt: supersededAt.toISOString(),
        closeReason: null,
        closeNote: null,
        performedAt: null,
        archiveAt: null,
      };
    }

    const archiveAt = new Date(
      dueAt.getTime() + MEDICAL_REMINDER_ARCHIVE_DAYS * DAY_MS,
    );

    if (archiveAt.toISOString().slice(0, 10) < today) {
      return {
        status: 'EXPIRED',
        closedBy: null,
        completedAt: archiveAt.toISOString(),
        closeReason: null,
        closeNote: null,
        performedAt: null,
        archiveAt: null,
      };
    }

    return {
      status: this.getStatus(dueAt, today),
      closedBy: null,
      completedAt: null,
      closeReason: null,
      closeNote: null,
      performedAt: null,
      archiveAt: archiveAt.toISOString(),
    };
  }

  /** Датата на най-ранния по-нов запис от същия вид за същото животно. */
  private findSupersedingDate<T extends AdministeredItem>(
    all: T[],
    item: T,
    isSameKind: (a: T, b: T) => boolean,
  ): Date | null {
    let earliest: Date | null = null;

    for (const other of all) {
      if (other.id === item.id) continue;
      if (other.medicalRecord.animal.id !== item.medicalRecord.animal.id) continue;
      if (!isSameKind(item, other)) continue;
      if (!this.isNewer(other, item)) continue;

      if (!earliest || other.administeredAt < earliest) {
        earliest = other.administeredAt;
      }
    }

    return earliest;
  }

  /** По-късна дата на поставяне, а при еднаква дата – създаден по-късно. */
  private isNewer(candidate: AdministeredItem, item: AdministeredItem): boolean {
    const byDate = candidate.administeredAt.getTime() - item.administeredAt.getTime();

    if (byDate !== 0) return byDate > 0;

    return candidate.createdAt.getTime() > item.createdAt.getTime();
  }

  private normalize(value: string): string {
    return value.trim().toLowerCase();
  }

  /** Днешната дата в часовата зона на България, във формат YYYY-MM-DD. */
  private getToday(): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Sofia',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }

  private getStatus(dueAt: Date, today: string): DueStatus {
    const dueDate = dueAt.toISOString().slice(0, 10);

    return dueDate < today ? 'OVERDUE' : 'UPCOMING';
  }
}