// src/medical-issues/medical-issues.controller.ts
import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { RolesGuard } from '../guards/roles.guard';
import { Role } from '../guards/role.decorator';
import { MedicalIssuesService } from './medical-issues.service';
import { CreateMedicalIssueDto } from './dto/create-medical-issue.dto';
import { UpdateMedicalIssueDto } from './dto/update-medical-issue.dto';

@Controller('medical-issues')
export class MedicalIssuesController {
  constructor(private readonly service: MedicalIssuesService) {}

  // Prices and the issue list are managed from the admin dashboard only
  @Post()
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Role('admin')
  create(@Body() dto: CreateMedicalIssueDto) {
    return this.service.create(dto);
  }

  @Get()
  findAll() {
    return this.service.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Patch(':id')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Role('admin')
  update(@Param('id') id: string, @Body() updateDto: UpdateMedicalIssueDto) {
    return this.service.update(id, updateDto);
  }

  @Delete(':id')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Role('admin')
  delete(@Param('id') id: string) {
    return this.service.delete(id);
  }
}
