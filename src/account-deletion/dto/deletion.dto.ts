import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class AppDeletionRequestDto {
  @ApiPropertyOptional({ description: 'Why the user is leaving (optional)' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class AdminDeletionNoteDto {
  @ApiPropertyOptional({ description: 'How ownership was confirmed, or why it was rejected' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
