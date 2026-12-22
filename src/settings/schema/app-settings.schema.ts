import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

// Platform settings admins can change without a release. A single document
// (key "global"); a missing field falls back to DEFAULT_SETTINGS.
@Schema({ timestamps: true, collection: 'appsettings' })
export class AppSettings {
  @Prop({ required: true, unique: true, default: 'global' })
  key: string;

  /** PioCoins paid to a user when someone signs up with their referral code */
  @Prop({ min: 0 })
  referralBonus?: number;

  /** Admin who last changed the settings */
  @Prop()
  updatedBy?: string;
}

export type AppSettingsDocument = AppSettings & Document;
export const AppSettingsSchema = SchemaFactory.createForClass(AppSettings);

export const DEFAULT_SETTINGS = {
  referralBonus: 10,
};
