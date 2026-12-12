import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { SnowflakeIdGenerator } from 'utils/idGenerator';

const snowflakeIdGenerator = new SnowflakeIdGenerator();

export type EmergencyStockDocument = EmergencyStock & Document;

@Schema({ timestamps: true })
export class EmergencyStock {
  @Prop({
    type: String,
    default: () => snowflakeIdGenerator.generate(),
    required: true,
  })
  _id: string;

  // Location details are optional: a caller at the scene sends GPS only
  @Prop({ default: '' })
  state: string;

  @Prop({ default: '' })
  ward: string;

  @Prop({ default: '' })
  lga: string;

  @Prop({ default: '' })
  natureOfIncident: string;

  @Prop({ default: '' })
  address: string;

  @Prop({ default: '' })
  landmark: string;

  @Prop({ type: Number })
  latitude?: number;

  @Prop({ type: Number })
  longitude?: number;

  @Prop({ type: Number })
  distanceKm?: number;

  @Prop({ required: true })
  services_amount: number;

  @Prop({ required: true })
  percentage_amount: number;

  @Prop({ type: String, ref: 'User', required: true })
  caller: string;

  @Prop({ type: String, ref: 'User', required: true })
  facility: string;
}

export const EmergencyStockSchema =
  SchemaFactory.createForClass(EmergencyStock);
