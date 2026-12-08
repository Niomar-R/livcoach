import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PageQueryDto } from '../../../common/pagination.js';

export class RequestDeletionDto {
  @ApiProperty({
    description:
      'De volledige naam van de klant (voornaam en achternaam) ter bevestiging; geen deelnaam.',
    maxLength: 200,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  confirmName!: string;
}

export class ListPrivacyJobsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({
    description: 'Alleen de taken van deze klant (eigen onderneming; anders 404).',
  })
  @IsOptional()
  @IsUUID()
  clientId?: string;
}
