import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { WalletModule } from 'src/wallet/wallet.module';
import { NotificationModule } from 'src/services/notifications/notification.module';
import { User, UserSchema } from 'src/user/Schema/user.schema';

import {
  PharmacyStock,
  PharmacyStockSchema,
} from './schema/pharmacy-stock.schema';
import { PharmacyStockService } from './pharmacy-stock.service';
import { PharmacyStockController } from './pharmacy-stock.controller';
import { Wallet, WalletSchema } from 'src/wallet/schema/wallet.schema';
import {
  PharmacySale,
  PharmacySaleSchema,
} from './schema/pharmacyOrder.schema';
import {
  PharmacyRxShare,
  PharmacyRxShareSchema,
} from './schema/pharmacy-rx-share.schema';
import {
  Prescription,
  PrescriptionSchema,
} from 'src/sessions/schema/prescription.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: PharmacyStock.name, schema: PharmacyStockSchema },
      { name: User.name, schema: UserSchema },
      { name: Wallet.name, schema: WalletSchema },
      { name: PharmacySale.name, schema: PharmacySaleSchema },
      { name: PharmacyRxShare.name, schema: PharmacyRxShareSchema },
      { name: Prescription.name, schema: PrescriptionSchema },
    ]),
    WalletModule,
    NotificationModule,
  ],
  controllers: [PharmacyStockController],
  providers: [PharmacyStockService],
})
export class PharmacyStockModule {}
