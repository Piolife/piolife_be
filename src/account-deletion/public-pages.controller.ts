import { Body, Controller, Get, Header, HttpCode, Post } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { AccountDeletionService } from './account-deletion.service';
import { deleteAccountPage, privacyPolicyPage } from './public-pages';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * Served without the /api/v12 prefix (see main.ts) so the links Google Play
 * shows are short: /privacy-policy and /delete-account.
 */
@ApiExcludeController()
@Controller()
export class PublicPagesController {
  constructor(private readonly deletion: AccountDeletionService) {}

  @Get('privacy-policy')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=300')
  privacyPolicy() {
    return privacyPolicyPage();
  }

  @Get('delete-account')
  @Header('Content-Type', 'text/html; charset=utf-8')
  deleteAccountForm() {
    return deleteAccountPage();
  }

  // A plain object body skips the global DTO validation; checked by hand so a
  // mistake re-shows the form with a message instead of a JSON error
  @Post('delete-account')
  @HttpCode(200)
  @Header('Content-Type', 'text/html; charset=utf-8')
  async submitDeletion(@Body() body: Record<string, unknown>) {
    const values = {
      email: text(body?.email, 254),
      phoneNumber: text(body?.phoneNumber, 20),
      reason: text(body?.reason, 500),
    };
    if (!EMAIL.test(values.email)) {
      return deleteAccountPage({ error: 'Enter the email address on your account.', values });
    }
    await this.deletion.requestFromWeb(values);
    return deleteAccountPage({ sent: true });
  }
}
