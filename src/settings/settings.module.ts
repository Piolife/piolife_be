import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AppSettings, AppSettingsSchema } from './schema/app-settings.schema';
import { SettingsService } from './settings.service';
import { SettingsController } from './settings.controller';

// Global so any service (e.g. signup paying the referral bonus) can read settings
@Global()
@Module({
  imports: [MongooseModule.forFeature([{ name: AppSettings.name, schema: AppSettingsSchema }])],
  controllers: [SettingsController],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
