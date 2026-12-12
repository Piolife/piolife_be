/**
 * admin-alert.schema.ts
 * Issues raised to Piolife admin from inside the app (e.g. a doctor flagging a
 * problem with a patient during a consultation — PRD "alert button").
 */
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { SnowflakeIdGenerator } from 'utils/idGenerator';

const snowflakeIdGenerator = new SnowflakeIdGenerator();
export type AdminAlertDocument = AdminAlert & Document;

@Schema({ timestamps: true })
export class AdminAlert {
  @Prop({
    type: String,
    default: () => snowflakeIdGenerator.generate(),
    required: true,
  })
  _id: string;

  @Prop({ required: true })
  userId: string;

  @Prop()
  role: string;

  @Prop({ required: true })
  message: string;

  @Prop()
  consultationId?: string;

  @Prop({ enum: ['open', 'resolved'], default: 'open' })
  status: string;

  @Prop()
  resolvedAt?: Date;
}

export const AdminAlertSchema = SchemaFactory.createForClass(AdminAlert);
