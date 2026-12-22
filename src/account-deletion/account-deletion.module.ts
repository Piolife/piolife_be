import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { User, UserSchema } from '../user/Schema/user.schema';
import { Wallet, WalletSchema } from '../wallet/schema/wallet.schema';
import { Payout, PayoutSchema } from '../wallet/schema/payout.schema';
import { AccountDeletionRequest, AccountDeletionRequestSchema } from './schema/deletion-request.schema';
import { AccountDeletionService } from './account-deletion.service';
import { AccountDeletionController } from './account-deletion.controller';
import { PublicPagesController } from './public-pages.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AccountDeletionRequest.name, schema: AccountDeletionRequestSchema },
      { name: User.name, schema: UserSchema },
      { name: Wallet.name, schema: WalletSchema },
      { name: Payout.name, schema: PayoutSchema },
    ]),
  ],
  controllers: [AccountDeletionController, PublicPagesController],
  providers: [AccountDeletionService],
})
export class AccountDeletionModule {}
