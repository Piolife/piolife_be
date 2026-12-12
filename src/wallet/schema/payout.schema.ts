/**
 * payout.schema.ts
 * A provider's "Credit Me" request and its life cycle (PRD: credit me → admin
 * pays → provider presses OK). Also the payment statement between Piolife and
 * the provider, with dates.
 */
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { SnowflakeIdGenerator } from 'utils/idGenerator';

const snowflakeIdGenerator = new SnowflakeIdGenerator();
export type PayoutDocument = Payout & Document;

export enum PayoutStatus {
  PENDING = 'pending', // requested, waiting for admin
  PAID = 'paid', // admin has paid, waiting for the provider's OK
  CONFIRMED = 'confirmed', // provider pressed OK
  REJECTED = 'rejected', // admin refused; amount returned to the wallet
}

@Schema({ timestamps: true })
export class Payout {
  @Prop({ type: String, default: () => snowflakeIdGenerator.generate(), required: true })
  _id: string;

  @Prop({ required: true })
  userId: string;

  @Prop()
  role: string;

  @Prop({ required: true })
  amount: number;

  @Prop({ enum: Object.values(PayoutStatus), default: PayoutStatus.PENDING })
  status: string;

  // Bank details at the time of the request, so the statement stays accurate
  @Prop({ type: Object })
  bankDetails?: { bankName?: string; accountName?: string; accountNumber?: string };

  @Prop()
  note?: string;

  @Prop()
  paidAt?: Date;

  @Prop()
  confirmedAt?: Date;
}

export const PayoutSchema = SchemaFactory.createForClass(Payout);
