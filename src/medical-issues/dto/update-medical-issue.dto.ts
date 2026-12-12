import { IsOptional, IsString, IsNumber, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateMedicalIssueDto {
  @ApiPropertyOptional({ description: 'Updated name of the medical issue' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: 'Updated image for the issue' })
  @IsOptional()
  @IsString()
  image?: string;

  @ApiPropertyOptional({ description: 'Updated description of the issue' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: 'Updated price for consultation', example: 6000 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  price?: number;
}
