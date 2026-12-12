import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { User, UserSchema } from '../user/Schema/user.schema';
import { Wallet, WalletSchema } from '../wallet/schema/wallet.schema';
import { Consultations, ConsultationsSchema } from '../sessions/schema/consultations.schema';
import { Loan, LoanSchema } from '../loan/schema/loan.schema';
import { EmergencyStock, EmergencyStockSchema } from '../emergency/schema/emergency.schema';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AlertsController } from './alerts.controller';
import { AdminAlert, AdminAlertSchema } from './schema/admin-alert.schema';
import { Payout, PayoutSchema } from '../wallet/schema/payout.schema';
import { NotificationModule } from '../services/notifications/notification.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: Wallet.name, schema: WalletSchema },
      { name: Consultations.name, schema: ConsultationsSchema },
      { name: Loan.name, schema: LoanSchema },
      { name: EmergencyStock.name, schema: EmergencyStockSchema },
      { name: AdminAlert.name, schema: AdminAlertSchema },
      { name: Payout.name, schema: PayoutSchema },
    ]),
    NotificationModule,
  ],
  controllers: [AdminController, AlertsController],
  providers: [AdminService],
})
export class AdminModule {}
