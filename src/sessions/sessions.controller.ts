/**
 * sessions.controller.ts — PATCHED
 *
 * FIXES vs original:
 * 1. GET practitioners now accepts query params (frontend calls GET not POST)
 * 2. POST practitioners kept for backwards compat
 * 3. GET prescriptions/user/:userId — prescription schema uses `complain` not `complaint`
 *    and `advice` not `prognosis` — frontend field names aligned in DTO patch
 * 4. Duplicate route GET history/:userId & GET history/:practitionerId (same path!) — FIXED
 *    by renaming practitioner history to GET history/practitioner/:practitionerId
 * 5. createPrescription requires JWT but request has no @UseGuards — added
 */
import {
  Controller,
  Post,
  Patch,
  Get,
  Body,
  Param,
  BadRequestException,
  NotFoundException,
  UseGuards,
  Req,
  Query,
  ForbiddenException,
} from '@nestjs/common';
import { SessionsService } from './sessions.service';
import {
  BookSessionDto,
  CreateConsultationDto,
  CreatePrescriptionDto,
  CreateReviewDto,
} from './dto/create-session.dto';
import {
  ApiTags,
  ApiOperation,
  ApiParam,
  ApiBody,
  ApiResponse,
  ApiQuery,
} from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';

interface RequestWithUser extends Request {
  user: { userId: string; username: string; role?: string };
}

// Medical records are only for the person themselves (or admin)
const assertSelfOrAdmin = (req: RequestWithUser, userId: string) => {
  if (req.user?.userId?.toString() !== userId && req.user?.role !== 'admin') {
    throw new ForbiddenException('Access denied.');
  }
};

@ApiTags('Sessions')
@Controller('sessions')
export class SessionsController {
  constructor(private readonly service: SessionsService) {}

  // ── Sessions ──────────────────────────────────────────────────────────────

  @Get('pending/:practitionerId')
  @UseGuards(AuthGuard('jwt'))
  async getPendingSessions(@Param('practitionerId') practitionerId: string, @Req() req: RequestWithUser) {
    assertSelfOrAdmin(req, practitionerId);
    return this.service.getPendingSessionsForPractitioner(practitionerId);
  }

  @Get('with-review/:sessionId')
  async getSessionWithReview(@Param('sessionId') sessionId: string) {
    if (!sessionId) throw new BadRequestException('sessionId is required');
    return this.service.getSessionWithReview(sessionId);
  }

  @Get('history/:userId')
  @UseGuards(AuthGuard('jwt'))
  async getUserSessionHistory(@Param('userId') userId: string, @Req() req: RequestWithUser) {
    if (!userId) throw new BadRequestException('userId is required');
    assertSelfOrAdmin(req, userId);
    return this.service.getSessionsForUser(userId);
  }

  // FIX: was GET history/:practitionerId — clashes with GET history/:userId (same path)
  @Get('history/practitioner/:practitionerId')
  @UseGuards(AuthGuard('jwt'))
  async getPractitionerSessionHistory(
    @Param('practitionerId') practitionerId: string,
    @Req() req: RequestWithUser,
  ) {
    if (!practitionerId)
      throw new BadRequestException('practitionerId is required');
    assertSelfOrAdmin(req, practitionerId);
    return this.service.getSessionsForPractitionerId(practitionerId);
  }

  // ── Practitioners matching ─────────────────────────────────────────────────

  // FIX: frontend calls GET /sessions/practitioners?issueIds=...&language=...
  // Original was POST only — added GET version
  @Get('practitioners')
  @ApiOperation({
    summary: 'Find matching practitioners (GET version for frontend)',
  })
  @ApiQuery({ name: 'issueIds', required: false, type: String })
  @ApiQuery({ name: 'language', required: false, type: String })
  @ApiQuery({ name: 'userId', required: false, type: String })
  async getMatchingPractitionersQuery(
    @Query('issueIds') issueIds?: string,
    @Query('language') language?: string,
    @Query('userId') userId?: string,
  ): Promise<any> {
    const specialty = issueIds ? issueIds.split(',').filter(Boolean) : [];
    const languageProficiency = language ? [language] : [];
    const dto: BookSessionDto = {
      specialty,
      languageProficiency,
      userId: userId ?? '',
    };
    return this.service.findMatchingPractitioners(dto);
  }

  @Post('practitioners')
  async getMatchingPractitioners(@Body() dto: BookSessionDto): Promise<any> {
    return this.service.findMatchingPractitioners(dto);
  }

  @Post('book-session')
  async bookSession(@Body() dto: BookSessionDto) {
    return this.service.bookSessionWithAnyPractitioner(dto);
  }

  @Post('review')
  async submitReview(@Body() dto: CreateReviewDto) {
    if (!dto.practitionerId) {
      throw new BadRequestException('practitionerId is required');
    }
    return this.service.submitReview(dto, dto.practitionerId);
  }

  // ── Consultations ─────────────────────────────────────────────────────────

  @Post('consultations')
  @UseGuards(AuthGuard('jwt'))
  async createConsultation(
    @Body() dto: CreateConsultationDto,
    @Req() req: RequestWithUser,
  ) {
    const userId = req.user.userId;
    if (!userId) {
      throw new BadRequestException('userId is required');
    }
    return this.service.create(dto, userId);
  }

  @Get('consultations/user/:userId')
  @UseGuards(AuthGuard('jwt'))
  async getConsultationsByUser(@Param('userId') userId: string, @Req() req: RequestWithUser): Promise<any> {
    if (!userId) throw new BadRequestException('userId is required');
    assertSelfOrAdmin(req, userId);
    return this.service.getConsultationsByUser(userId);
  }

  @Get('consultations/practitioner/:practitionerId')
  @UseGuards(AuthGuard('jwt'))
  async getConsultationsByPractitioner(
    @Param('practitionerId') practitionerId: string,
    @Req() req: RequestWithUser,
  ): Promise<any> {
    if (!practitionerId)
      throw new BadRequestException('practitionerId is required');
    assertSelfOrAdmin(req, practitionerId);
    return this.service.getConsultationsByPractitioner(practitionerId);
  }

  @Patch('consultations/:id/awaiting-prescription')
  @UseGuards(AuthGuard('jwt'))
  async setAwaitingPrescription(@Param('id') id: string, @Req() req: RequestWithUser) {
    if (!id) throw new BadRequestException('consultationId is required');
    await this.service.assertConsultationParticipant(id, req.user);
    try {
      return await this.service.markConsultationAwaitingPrescription(id);
    } catch {
      throw new NotFoundException('Consultation not found');
    }
  }

  @Post('consultations/:id/join')
  @UseGuards(AuthGuard('jwt'))
  async doctorJoins(@Param('id') id: string, @Req() req: RequestWithUser) {
    if (req.user.role !== 'medical_practitioner') {
      throw new ForbiddenException('Only doctors can join a consultation.');
    }
    return this.service.doctorJoinsConsultation(id, req.user.userId);
  }

  @Get('consultations/:id/patient-file')
  @UseGuards(AuthGuard('jwt'))
  async patientFile(@Param('id') id: string, @Req() req: RequestWithUser) {
    return this.service.getPatientFile(id, req.user.userId);
  }

  @Post('consultations/:id/notify-doctor')
  @UseGuards(AuthGuard('jwt'))
  async notifyDoctorForPrescription(@Param('id') id: string, @Req() req: RequestWithUser) {
    if (!id) throw new BadRequestException('consultationId is required');
    await this.service.assertConsultationParticipant(id, req.user);
    await this.service.notifyDoctorForPrescription(id);
    return { message: 'Doctor notified' };
  }

  // ── Prescriptions ─────────────────────────────────────────────────────────

  // FIX: original had no @UseGuards here — anyone could write a prescription
  @Post('prescriptions')
  @UseGuards(AuthGuard('jwt'))
  async createPrescription(
    @Body() dto: CreatePrescriptionDto,
    @Req() req: RequestWithUser,
  ) {
    const practitionerId = req.user.userId;
    // Only doctors write reports — submitting one is what pays the doctor
    if (req.user.role !== 'medical_practitioner') {
      throw new ForbiddenException('Only doctors can submit a consultation report.');
    }
    if ((!dto.userId && !dto.patientId) || !practitionerId) {
      throw new BadRequestException('userId and practitionerId are required');
    }
    // Ensure practitionerId in body matches authenticated user
    dto.practitionerId = practitionerId;
    return this.service.createPrescription(dto);
  }

  @Get('prescriptions/consultation/:consultationId')
  @UseGuards(AuthGuard('jwt'))
  async getPrescriptionByConsultation(
    @Param('consultationId') consultationId: string,
    @Req() req: RequestWithUser,
  ): Promise<any> {
    if (!consultationId)
      throw new BadRequestException('consultationId is required');
    await this.service.assertConsultationParticipant(consultationId, req.user);
    return this.service.getPrescriptionByConsultationId(consultationId);
  }

  @Get('prescriptions/user/:userId')
  @UseGuards(AuthGuard('jwt'))
  async getPrescriptionsByUser(@Param('userId') userId: string, @Req() req: RequestWithUser): Promise<any> {
    if (!userId) throw new BadRequestException('userId is required');
    // PRD: a doctor may read the patient's history only around their consultation
    const isSelfOrAdmin = req.user?.userId?.toString() === userId || req.user?.role === 'admin';
    if (!isSelfOrAdmin && !(await this.service.doctorHasRecentAccess(req.user.userId, userId))) {
      throw new ForbiddenException('Access denied.');
    }
    return this.service.getPrescriptionsByUser(userId);
  }

  @Get('prescriptions/practitioner/:practitionerId')
  @UseGuards(AuthGuard('jwt'))
  async getPrescriptionsByPractitioner(
    @Param('practitionerId') practitionerId: string,
    @Req() req: RequestWithUser,
  ): Promise<any> {
    if (!practitionerId)
      throw new BadRequestException('practitionerId is required');
    assertSelfOrAdmin(req, practitionerId);
    return this.service.getPrescriptionsByPractitioner(practitionerId);
  }
}
