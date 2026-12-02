import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule, minutes } from '@nestjs/throttler';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module.js';
import { AnimalsModule } from './animals/animals.module.js';
import { AuthModule } from './auth/auth.module.js';
import { MedicalRecordsModule } from './medical-records/medical-records.module.js';
import { RemindersModule } from './reminders/reminders.module.js';
import { VetsModule } from './vets/vets.module.js';
import { AdminModule } from './admin/admin.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: minutes(1), limit: 100 }],
      errorMessage: 'Твърде много заявки. Опитай отново след малко.',
    }),
    PrismaModule,
    AnimalsModule,
    AuthModule,
    MedicalRecordsModule,
    RemindersModule,
    VetsModule,
    AdminModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}