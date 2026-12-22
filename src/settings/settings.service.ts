import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppSettings, AppSettingsDocument, DEFAULT_SETTINGS } from './schema/app-settings.schema';
import { UpdateSettingsDto } from './dto/update-settings.dto';

export type Settings = typeof DEFAULT_SETTINGS & { updatedAt?: Date; updatedBy?: string };

@Injectable()
export class SettingsService {
  constructor(
    @InjectModel(AppSettings.name) private readonly settingsModel: Model<AppSettingsDocument>,
  ) {}

  /** Current settings; anything never set uses its default. Read on every use so admin changes apply at once. */
  async get(): Promise<Settings> {
    const doc: any = await this.settingsModel.findOne({ key: 'global' }).lean();
    return {
      referralBonus: doc?.referralBonus ?? DEFAULT_SETTINGS.referralBonus,
      updatedAt: doc?.updatedAt,
      updatedBy: doc?.updatedBy,
    };
  }

  async update(dto: UpdateSettingsDto, adminId?: string): Promise<Settings> {
    const $set: Record<string, unknown> = { updatedBy: adminId };
    if (dto.referralBonus !== undefined) $set.referralBonus = dto.referralBonus;
    await this.settingsModel.updateOne({ key: 'global' }, { $set }, { upsert: true });
    return this.get();
  }
}
