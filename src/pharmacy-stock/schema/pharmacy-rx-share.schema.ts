import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { SnowflakeIdGenerator } from 'utils/idGenerator';

const snowflakeIdGenerator = new SnowflakeIdGenerator();

export type PharmacyRxShareDocument = PharmacyRxShare & Document;

@Schema({ timestamps: true })
export class PharmacyRxShare {
  @Prop({
    type: String,
    default: () => snowflakeIdGenerator.generate(),
    required: true,
  })
  _id: string;

  @Prop({ type: String, ref: 'Prescription', required: true })
  prescriptionId: string;

  @Prop({ type: String, ref: 'User', required: true })
  pharmacyId: string;

  @Prop({ type: String, ref: 'User', required: true })
  patientId: string;

  // pending → viewed → fulfilled
  @Prop({ default: 'pending' })
  status: string;
}

export const PharmacyRxShareSchema =
  SchemaFactory.createForClass(PharmacyRxShare);
