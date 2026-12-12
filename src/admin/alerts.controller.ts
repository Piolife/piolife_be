/**
 * alerts.controller.ts
 * Lets any logged-in user raise an alert to Piolife admin. Admins read and
 * resolve alerts through /admin/alerts.
 */
import { BadRequestException, Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminService } from './admin.service';

@ApiTags('Alerts')
@Controller('alerts')
export class AlertsController {
  constructor(private readonly adminService: AdminService) {}

  @Post()
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({ summary: 'Raise an alert to Piolife admin' })
  createAlert(
    @Req() req: any,
    @Body('message') message?: string,
    @Body('consultationId') consultationId?: string,
  ) {
    const text = message?.toString().trim();
    if (!text) throw new BadRequestException('Alert message is required.');
    return this.adminService.createAlert(req.user.userId, text.slice(0, 1000), consultationId);
  }
}
