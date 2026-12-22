import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export enum DeletionRequestStatus {
  PENDING = 'pending',
  COMPLETED = 'completed',
  REJECTED = 'rejected',
}

/**
 * A request to delete an account (Google Play "account deletion" requirement).
 * From the app the user is signed in, so the account is known and locked at
 * once. From the web form anyone can type an email, so admin confirms with the
 * account owner before completing.
 */
@Schema({ timestamps: true, collection: 'accountdeletionrequests' })
export class AccountDeletionRequest {
  @Prop({ required: true, enum: ['app', 'web'] })
  source: 'app' | 'web';

  /** Email as given (web) or the account's email at the time (app) */
  @Prop({ required: true, lowercase: true, trim: true })
  email: string;

  @Prop({ trim: true })
  phoneNumber?: string;

  @Prop({ trim: true, maxlength: 500 })
  reason?: string;

  /** Accounts this request covers (one per role registered with this email) */
  @Prop({ type: [String], default: [] })
  userIds: string[];

  @Prop({ enum: Object.values(DeletionRequestStatus), default: DeletionRequestStatus.PENDING })
  status: DeletionRequestStatus;

  /** Admin's note: why it was rejected, or how ownership was confirmed */
  @Prop()
  note?: string;

  @Prop()
  handledBy?: string;

  @Prop()
  completedAt?: Date;
}

export type AccountDeletionRequestDocument = AccountDeletionRequest & Document;
export const AccountDeletionRequestSchema = SchemaFactory.createForClass(AccountDeletionRequest);
