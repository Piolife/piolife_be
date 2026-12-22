import { Body, Controller, Get, Patch, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '../guards/role.decorator';
import { RolesGuard } from '../guards/roles.guard';
import { SettingsService } from './settings.service';
import { UpdateSettingsDto } from './dto/update-settings.dto';

@ApiTags('Settings')
@Controller()
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  /** Public: what the app shows users (e.g. "earn 10 PioCoins per referral") */
  @Get('settings/rewards')
  @ApiOperation({ summary: 'Current referral bonus' })
  async rewards() {
    const { referralBonus } = await this.settingsService.get();
    return { referralBonus };
  }

  @Get('admin/settings')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Role('admin')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Admin: read platform settings' })
  get() {
    return this.settingsService.get();
  }

  @Patch('admin/settings')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Role('admin')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Admin: change platform settings (referral bonus)' })
  update(@Body() dto: UpdateSettingsDto, @Req() req: any) {
    return this.settingsService.update(dto, req.user?.userId);
  }
}
