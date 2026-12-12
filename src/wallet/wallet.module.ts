import { Module } from '@nestjs/common';
import { WalletController } from './wallet.controller';
import { WalletService } from './wallet.service';
import { MongooseModule } from '@nestjs/mongoose';
import { Wallet, WalletSchema } from './schema/wallet.schema';
import { UserSchema } from 'src/user/Schema/user.schema';
import { Consultations, ConsultationsSchema } from 'src/sessions/schema/consultations.schema';
import { Payout, PayoutSchema } from './schema/payout.schema';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: Wallet.name, schema: WalletSchema }]),
    MongooseModule.forFeature([{ name: 'User', schema: UserSchema }]),
    MongooseModule.forFeature([{ name: Consultations.name, schema: ConsultationsSchema }]),
    MongooseModule.forFeature([{ name: Payout.name, schema: PayoutSchema }]),
  ],
  controllers: [WalletController],
  providers: [WalletService],
  exports: [WalletService],
})
export class WalletModule {}
