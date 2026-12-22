import { Body, Controller, DefaultValuePipe, Get, Param, ParseIntPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '../guards/role.decorator';
import { RolesGuard } from '../guards/roles.guard';
import { AccountDeletionService } from './account-deletion.service';
import { AdminDeletionNoteDto, AppDeletionRequestDto } from './dto/deletion.dto';

@ApiTags('Account deletion')
@Controller()
export class AccountDeletionController {
  constructor(private readonly deletion: AccountDeletionService) {}

  /** Settings → Delete account. Locks the account at once; admin completes within 30 days. */
  @Post('account-deletion/me')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Ask for my account to be deleted' })
  requestMine(@Req() req: any, @Body() dto: AppDeletionRequestDto) {
    return this.deletion.requestFromApp(req.user.userId, dto.reason);
  }

  @Get('admin/deletion-requests')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Role('admin')
  @ApiBearerAuth()
  list(
    @Query('status') status = 'pending',
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number,
  ) {
    return this.deletion.list(status, page, Math.min(limit, 100));
  }

  @Patch('admin/deletion-requests/:id/complete')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Role('admin')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Admin: delete the personal data of the accounts on this request' })
  complete(@Param('id') id: string, @Req() req: any, @Body() dto: AdminDeletionNoteDto) {
    return this.deletion.complete(id, req.user?.userId, dto.note);
  }

  @Patch('admin/deletion-requests/:id/reject')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Role('admin')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Admin: reject or cancel the request and unlock the account' })
  reject(@Param('id') id: string, @Req() req: any, @Body() dto: AdminDeletionNoteDto) {
    return this.deletion.reject(id, req.user?.userId, dto.note);
  }
}
