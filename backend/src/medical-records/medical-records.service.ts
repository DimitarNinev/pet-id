import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { MedicalRecordType, UserRole } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service.js';
import { CreateMedicalRecordDto } from './dto/create-medical-record.dto.js';
import { CorrectMedicalRecordDto } from './dto/correct-medical-record.dto.js';

const CORRECTABLE_TYPES: MedicalRecordType[] = [
    MedicalRecordType.EXAMINATION,
    MedicalRecordType.VACCINATION,
    MedicalRecordType.DEWORMING,
];

const RECORD_INCLUDE = {
    examination: true,
    vaccination: true,
    deworming: true,
    labResult: true,
    createdBy: {
        select: {
            id: true,
            firstName: true,
            lastName: true,
            role: true,
        },
    },
    correctedBy: {
        select: {
            id: true,
            firstName: true,
            lastName: true,
        },
    },
} as const;

@Injectable()
export class MedicalRecordsService {
    constructor(private readonly prisma: PrismaService) { }

    private async getUser(userId: string) {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
            select: {
                id: true,
                role: true,
                vetApproved: true,
            },
        });

        if (!user) {
            throw new ForbiddenException('Потребителят не е намерен.');
        }

        return user;
    }

    private async getAnimal(animalId: string) {
        const animal = await this.prisma.animal.findUnique({
            where: { id: animalId },
            select: { id: true },
        });

        if (!animal) {
            throw new NotFoundException('Животното не е намерено.');
        }

        return animal;
    }

    async findAll(userId: string, animalId: string) {
        const user = await this.getUser(userId);
        await this.getAnimal(animalId);

        if (user.role === UserRole.OWNER) {
            const ownership = await this.prisma.animalOwner.findFirst({
                where: { animalId, userId },
                select: { id: true },
            });

            if (!ownership) {
                throw new NotFoundException('Животното не е намерено.');
            }

            return this.prisma.medicalRecord.findMany({
                where: { animalId },
                include: {
                    examination: true,
                    vaccination: true,
                    deworming: true,
                    labResult: true,
                    organization: {
                        select: { id: true, name: true },
                    },
                    createdBy: {
                        select: {
                            id: true,
                            firstName: true,
                            lastName: true,
                            role: true,
                        },
                    },
                },
                orderBy: { occurredAt: 'desc' },
            });
        }

        if (user.role === UserRole.VET && user.vetApproved) {
            return this.prisma.medicalRecord.findMany({
                where: {
                    animalId,
                    type: { not: MedicalRecordType.OWNER_NOTE },
                    createdBy: { role: UserRole.VET },
                },
                include: {
                    examination: true,
                    vaccination: true,
                    deworming: true,
                    labResult: true,
                    organization: {
                        select: { id: true, name: true },
                    },
                    createdBy: {
                        select: {
                            id: true,
                            firstName: true,
                            lastName: true,
                            role: true,
                        },
                    },
                },
                orderBy: { occurredAt: 'desc' },
            });
        }

        throw new ForbiddenException(
            'Нямаш право да преглеждаш медицинските записи.',
        );
    }

    async create(
        userId: string,
        animalId: string,
        dto: CreateMedicalRecordDto,
    ) {
        const user = await this.getUser(userId);
        await this.getAnimal(animalId);

        // OWNER NOTE
        if (dto.type === MedicalRecordType.OWNER_NOTE) {
            if (user.role !== UserRole.OWNER) {
                throw new ForbiddenException(
                    'Само собственикът може да създава лични бележки.',
                );
            }

            const ownership = await this.prisma.animalOwner.findFirst({
                where: { animalId, userId },
                select: { id: true },
            });

            if (!ownership) {
                throw new NotFoundException('Животното не е намерено.');
            }

            if (
                dto.examination ||
                dto.vaccination ||
                dto.labResult ||
                dto.deworming
            ) {
                throw new BadRequestException(
                    'Личната бележка не трябва да съдържа специализирани медицински данни.',
                );
            }

            return this.prisma.medicalRecord.create({
                data: {
                    animalId,
                    createdById: userId,
                    type: MedicalRecordType.OWNER_NOTE,
                    title: dto.title,
                    notes: dto.notes,
                    occurredAt: new Date(dto.occurredAt),
                },
                include: {
                    examination: true,
                    vaccination: true,
                    deworming: true,
                    labResult: true,
                    createdBy: {
                        select: {
                            id: true,
                            firstName: true,
                            lastName: true,
                            role: true,
                        },
                    },
                },
            });
        }

        // APPROVED VET CHECK
        if (user.role !== UserRole.VET || !user.vetApproved) {
            throw new ForbiddenException(
                'Само одобрен ветеринар може да създава професионални медицински записи.',
            );
        }

        // ALLOWED TYPES CHECK
        if (
            dto.type !== MedicalRecordType.EXAMINATION &&
            dto.type !== MedicalRecordType.VACCINATION &&
            dto.type !== MedicalRecordType.DEWORMING
        ) {
            throw new BadRequestException(
                'Разрешено е създаването на преглед, ваксинация или обезпаразитяване.',
            );
        }

        // EXAMINATION
        if (dto.type === MedicalRecordType.EXAMINATION) {
            if (!dto.examination) {
                throw new BadRequestException(
                    'Данните за прегледа са задължителни.',
                );
            }

            if (dto.vaccination || dto.labResult || dto.deworming) {
                throw new BadRequestException(
                    'Записът от преглед не трябва да съдържа данни за други медицински процедури.',
                );
            }

            return this.prisma.medicalRecord.create({
                data: {
                    animalId,
                    createdById: userId,
                    type: MedicalRecordType.EXAMINATION,
                    title: dto.title,
                    notes: dto.notes,
                    occurredAt: new Date(dto.occurredAt),
                    examination: {
                        create: {
                            reason: dto.examination.reason,
                            symptoms: dto.examination.symptoms,
                            clinicalFindings: dto.examination.clinicalFindings,
                            diagnosis: dto.examination.diagnosis,
                            recommendations: dto.examination.recommendations,
                            weightKg: dto.examination.weightKg,
                            temperatureC: dto.examination.temperatureC,
                        },
                    },
                },
                include: {
                    examination: true,
                    vaccination: true,
                    deworming: true,
                    labResult: true,
                    createdBy: {
                        select: {
                            id: true,
                            firstName: true,
                            lastName: true,
                            role: true,
                        },
                    },
                },
            });
        }

        // VACCINATION
        if (dto.type === MedicalRecordType.VACCINATION) {
            if (!dto.vaccination) {
                throw new BadRequestException(
                    'Данните за ваксинацията са задължителни.',
                );
            }

            if (dto.examination || dto.labResult || dto.deworming) {
                throw new BadRequestException(
                    'Записът за ваксинация не трябва да съдържа данни за други медицински процедури.',
                );
            }

            return this.prisma.medicalRecord.create({
                data: {
                    animalId,
                    createdById: userId,
                    type: MedicalRecordType.VACCINATION,
                    title: dto.title,
                    notes: dto.notes,
                    occurredAt: new Date(dto.occurredAt),
                    vaccination: {
                        create: {
                            vaccineName: dto.vaccination.vaccineName,
                            manufacturer: dto.vaccination.manufacturer,
                            batchNumber: dto.vaccination.batchNumber,
                            administeredAt: new Date(
                                dto.vaccination.administeredAt,
                            ),
                            nextDueAt: dto.vaccination.nextDueAt
                                ? new Date(dto.vaccination.nextDueAt)
                                : undefined,
                            validUntil: dto.vaccination.validUntil
                                ? new Date(dto.vaccination.validUntil)
                                : undefined,
                            notes: dto.vaccination.notes,
                        },
                    },
                },
                include: {
                    examination: true,
                    vaccination: true,
                    deworming: true,
                    labResult: true,
                    createdBy: {
                        select: {
                            id: true,
                            firstName: true,
                            lastName: true,
                            role: true,
                        },
                    },
                },
            });
        }

        // DEWORMING
        if (!dto.deworming) {
            throw new BadRequestException(
                'Данните за обезпаразитяването са задължителни.',
            );
        }

        if (dto.examination || dto.vaccination || dto.labResult) {
            throw new BadRequestException(
                'Записът за обезпаразитяване не трябва да съдържа данни за други медицински процедури.',
            );
        }

        return this.prisma.medicalRecord.create({
            data: {
                animalId,
                createdById: userId,
                type: MedicalRecordType.DEWORMING,
                title: dto.title,
                notes: dto.notes,
                occurredAt: new Date(dto.occurredAt),
                deworming: {
                    create: {
                        productName: dto.deworming.productName,
                        manufacturer: dto.deworming.manufacturer,
                        batchNumber: dto.deworming.batchNumber,
                        dewormingType: dto.deworming.dewormingType,
                        administeredAt: new Date(
                            dto.deworming.administeredAt,
                        ),
                        dose: dto.deworming.dose,
                        administrationMethod:
                            dto.deworming.administrationMethod,
                        nextDueAt: dto.deworming.nextDueAt
                            ? new Date(dto.deworming.nextDueAt)
                            : undefined,
                        notes: dto.deworming.notes,
                    },
                },
            },
            include: {
                examination: true,
                vaccination: true,
                deworming: true,
                labResult: true,
                createdBy: {
                    select: {
                        id: true,
                        firstName: true,
                        lastName: true,
                        role: true,
                    },
                },
            },
        });
    }
    
    /**
     * Корекция на ветеринарен запис от одобрен ветеринар.
     * Пазим само последната корекция: кога, от кого и защо.
     */
    async correct(
        userId: string,
        animalId: string,
        recordId: string,
        dto: CorrectMedicalRecordDto,
    ) {
        const user = await this.getUser(userId);

        if (user.role !== UserRole.VET || !user.vetApproved) {
            throw new ForbiddenException(
                'Само одобрен ветеринар може да коригира медицински записи.',
            );
        }

        const record = await this.prisma.medicalRecord.findFirst({
            where: { id: recordId, animalId },
            select: {
                id: true,
                type: true,
                createdBy: { select: { role: true } },
            },
        });

        if (!record) {
            throw new NotFoundException('Записът не е намерен.');
        }

        if (
            record.createdBy.role !== UserRole.VET ||
            !CORRECTABLE_TYPES.includes(record.type)
        ) {
            throw new ForbiddenException('Този запис не може да се коригира.');
        }

        if (dto.type && dto.type !== record.type) {
            throw new BadRequestException('Видът на записа не може да се променя.');
        }

        const base = {
            title: dto.title,
            notes: dto.notes ?? null,
            occurredAt: new Date(dto.occurredAt),
            correctedAt: new Date(),
            correctionReason: dto.correctionReason,
            correctedBy: { connect: { id: userId } },
        };

        if (record.type === MedicalRecordType.EXAMINATION) {
            if (!dto.examination || dto.vaccination || dto.deworming) {
                throw new BadRequestException('Данните за прегледа са задължителни.');
            }

            return this.prisma.medicalRecord.update({
                where: { id: record.id },
                data: {
                    ...base,
                    examination: {
                        update: {
                            reason: dto.examination.reason ?? null,
                            symptoms: dto.examination.symptoms ?? null,
                            clinicalFindings: dto.examination.clinicalFindings ?? null,
                            diagnosis: dto.examination.diagnosis ?? null,
                            recommendations: dto.examination.recommendations ?? null,
                            weightKg: dto.examination.weightKg ?? null,
                            temperatureC: dto.examination.temperatureC ?? null,
                        },
                    },
                },
                include: RECORD_INCLUDE,
            });
        }

        if (record.type === MedicalRecordType.VACCINATION) {
            if (!dto.vaccination || dto.examination || dto.deworming) {
                throw new BadRequestException('Данните за ваксинацията са задължителни.');
            }

            return this.prisma.medicalRecord.update({
                where: { id: record.id },
                data: {
                    ...base,
                    vaccination: {
                        update: {
                            vaccineName: dto.vaccination.vaccineName,
                            manufacturer: dto.vaccination.manufacturer ?? null,
                            batchNumber: dto.vaccination.batchNumber ?? null,
                            administeredAt: new Date(dto.vaccination.administeredAt),
                            nextDueAt: dto.vaccination.nextDueAt
                                ? new Date(dto.vaccination.nextDueAt)
                                : null,
                            validUntil: dto.vaccination.validUntil
                                ? new Date(dto.vaccination.validUntil)
                                : null,
                            notes: dto.vaccination.notes ?? null,
                        },
                    },
                },
                include: RECORD_INCLUDE,
            });
        }

        if (!dto.deworming || dto.examination || dto.vaccination) {
            throw new BadRequestException('Данните за обезпаразитяването са задължителни.');
        }

        return this.prisma.medicalRecord.update({
            where: { id: record.id },
            data: {
                ...base,
                deworming: {
                    update: {
                        productName: dto.deworming.productName,
                        manufacturer: dto.deworming.manufacturer ?? null,
                        batchNumber: dto.deworming.batchNumber ?? null,
                        dewormingType: dto.deworming.dewormingType,
                        administeredAt: new Date(dto.deworming.administeredAt),
                        dose: dto.deworming.dose ?? null,
                        administrationMethod: dto.deworming.administrationMethod ?? null,
                        nextDueAt: dto.deworming.nextDueAt
                            ? new Date(dto.deworming.nextDueAt)
                            : null,
                        notes: dto.deworming.notes ?? null,
                    },
                },
            },
            include: RECORD_INCLUDE,
        });
    }
}
