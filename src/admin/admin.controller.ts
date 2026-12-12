import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Role } from '../guards/role.decorator';
import { RolesGuard } from '../guards/roles.guard';
import { AdminService } from './admin.service';

@Controller('admin')
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Role('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('stats')
  getStats() {
    return this.adminService.getStats();
  }

  @Get('users')
  getUsers(
    @Query('role') role?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
  ) {
    return this.adminService.getUsers(role, Number(page) || 1, Number(limit) || 20, search);
  }

  @Patch('users/:id/status')
  updateUserStatus(@Param('id') id: string, @Body('status') status: string) {
    return this.adminService.updateUserStatus(id, status);
  }

  @Get('consultations')
  getConsultations(@Query('page') page?: string, @Query('limit') limit?: string) {
    return this.adminService.getAllConsultations(Number(page) || 1, Number(limit) || 20);
  }

  @Get('loans')
  getLoans(@Query('page') page?: string, @Query('limit') limit?: string) {
    return this.adminService.getAllLoans(Number(page) || 1, Number(limit) || 20);
  }

  @Get('wallets')
  getWallets() {
    return this.adminService.getWalletOverview();
  }

  @Get('emergencies')
  getEmergencies(@Query('page') page?: string, @Query('limit') limit?: string) {
    return this.adminService.getEmergencies(Number(page) || 1, Number(limit) || 20);
  }

  @Get('alerts')
  getAlerts(
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminService.getAlerts(status, Number(page) || 1, Number(limit) || 20);
  }

  @Patch('alerts/:id/resolve')
  resolveAlert(@Param('id') id: string) {
    return this.adminService.resolveAlert(id);
  }

  @Post('notifications')
  notifyRole(
    @Body('role') role: string,
    @Body('title') title: string,
    @Body('body') body: string,
  ) {
    if (!title?.trim() || !body?.trim()) {
      throw new BadRequestException('Title and message are required.');
    }
    return this.adminService.notifyRole(role, title.trim(), body.trim());
  }

  @Get('payouts')
  getPayouts(
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminService.getPayouts(status, Number(page) || 1, Number(limit) || 20);
  }

  @Patch('payouts/:id/paid')
  markPayoutPaid(@Param('id') id: string) {
    return this.adminService.markPayoutPaid(id);
  }

  @Patch('payouts/:id/reject')
  rejectPayout(@Param('id') id: string, @Body('note') note?: string) {
    return this.adminService.rejectPayout(id, note);
  }
}
