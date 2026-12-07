import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  CLIENT_STATUSES,
  INTAKE_ANSWER_TYPES,
  type ClientStatus,
  type IntakeAnswerType,
} from '@livcoach/domain';
import { PageQueryDto } from '../../../common/pagination.js';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/u;
const bool = ({ value }: { value: unknown }) =>
  value === true || value === 'true' ? true : value === false || value === 'false' ? false : value;

export class ProfileDto {
  @ApiPropertyOptional({ example: '1990-04-23', nullable: true })
  @IsOptional()
  @Matches(DATE_ONLY)
  dateOfBirth?: string | null;
  @ApiPropertyOptional({ enum: ['female', 'male', 'other'], nullable: true })
  @IsOptional()
  @IsIn(['female', 'male', 'other'])
  sex?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(50)
  @Max(260)
  heightCm?: number | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(200) addressLine?:
    string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(20) postalCode?:
    string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(100) city?:
    string | null;
  @ApiPropertyOptional({ nullable: true, example: 'NL' })
  @IsOptional()
  @Matches(/^[A-Z]{2}$/u)
  country?: string | null;
}

export class CreateClientDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(100) firstName!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(100) lastName!: string;
  @ApiProperty() @IsEmail() @MaxLength(254) email!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(3) @MaxLength(30) phone?: string;
  @ApiPropertyOptional({ enum: CLIENT_STATUSES, default: 'prospect' })
  @IsOptional()
  @IsIn(CLIENT_STATUSES)
  status?: ClientStatus;
  @ApiPropertyOptional({ type: ProfileDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ProfileDto)
  profile?: ProfileDto;
}

export class UpdateClientDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100) firstName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100) lastName?: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() @MaxLength(254) email?: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(30)
  phone?: string | null;
  @ApiPropertyOptional({
    description: 'Of de klant zijn intake zelf mag invullen en inzien (keuze van de trainer).',
  })
  @IsOptional()
  @IsBoolean()
  intakeOpenForClient?: boolean;
}

export class SetStatusDto {
  @ApiProperty({ enum: CLIENT_STATUSES }) @IsIn(CLIENT_STATUSES) status!: ClientStatus;
}

export class ListClientsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Zoeken op naam of e-mailadres (elk woord moet voorkomen).' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
  @ApiPropertyOptional({ enum: CLIENT_STATUSES })
  @IsOptional()
  @IsIn(CLIENT_STATUSES)
  status?: ClientStatus;
  @ApiPropertyOptional({ description: 'Alleen gearchiveerde dossiers.' })
  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  archived?: boolean;
}

export class IncludeArchivedQueryDto {
  @ApiPropertyOptional() @IsOptional() @Transform(bool) @IsBoolean() includeArchived?: boolean;
}

export class CreateGoalDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(2000) description!: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE_ONLY) targetDate?: string;
}

export class UpdateGoalDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  description?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Matches(DATE_ONLY) targetDate?:
    string | null;
  @ApiPropertyOptional({ enum: ['open', 'achieved', 'abandoned'] })
  @IsOptional()
  @IsIn(['open', 'achieved', 'abandoned'])
  status?: 'open' | 'achieved' | 'abandoned';
  @ApiPropertyOptional() @IsOptional() @IsBoolean() archived?: boolean;
}

export class SetPreferenceDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(1000) value!: string;
}

export class CreateNoteDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(20000) body!: string;
}

export class UpdateNoteDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(20000) body?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() archived?: boolean;
}

export class CreateIntakeFormDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
}

export class QuestionDto {
  @ApiProperty({ example: 'injuries' }) @Matches(/^[a-z][a-z0-9_]{0,63}$/u) questionKey!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(1000) questionText!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) helpText?: string;
  @ApiProperty({ enum: INTAKE_ANSWER_TYPES })
  @IsIn(INTAKE_ANSWER_TYPES)
  answerType!: IntakeAnswerType;
  @ApiPropertyOptional({ type: String, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  options?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() required?: boolean;
}

export class SetQuestionsDto {
  @ApiProperty({ type: QuestionDto, isArray: true })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => QuestionDto)
  questions!: QuestionDto[];
}

export class StartIntakeDto {
  @ApiProperty() @IsUUID() formVersionId!: string;
}

export class AnswerDto {
  @ApiProperty() @Matches(/^[a-z][a-z0-9_]{0,63}$/u) questionKey!: string;
  @ApiProperty({
    description:
      'Tekst, getal, boolean of (meerkeuze) een lijst teksten, passend bij het antwoordtype van de vraag.',
  })
  @IsDefined()
  value!: string | number | boolean | string[];
}

export class SaveAnswersDto {
  @ApiProperty({ type: AnswerDto, isArray: true })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => AnswerDto)
  answers!: AnswerDto[];
}

export class CreateDocumentDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) title!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(255) filename!: string;
  @ApiProperty({ example: 'application/pdf' }) @IsString() @MaxLength(100) contentType!: string;
  @ApiProperty() @IsInt() @Min(1) @Max(104857600) sizeBytes!: number;
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() visibleToClient?: boolean;
}

export class UpdateDocumentDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(200) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() visibleToClient?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() archived?: boolean;
}

export class RecordConsentDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(64) type!: string;
  @ApiProperty({ description: 'Versie van de getoonde tekst (zie /crm/consent-definitions).' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  version!: string;
}
