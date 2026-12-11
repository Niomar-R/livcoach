import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';
import { EXERCISE_MUSCLE_ROLES } from '@livcoach/domain';
import { PageQueryDto } from '../../../common/pagination.js';

// Lengtes, aantallen en codes worden bewust in de service gecontroleerd (422 `validation_failed`,
// `invalid_alternative`); `null` waar het niet mag ook. De DTO's bewaken het type en begrenzen de arraygrootte
// ruim (ArrayMaxSize 100) zodat een gigantische body niet eerst volledig wordt gevalideerd.

export class MuscleGroupInputDto {
  @ApiProperty({ example: 'quadriceps' }) @IsString() muscleGroup!: string;
  @ApiPropertyOptional({ enum: EXERCISE_MUSCLE_ROLES, default: 'primary' })
  @IsOptional()
  @IsString()
  role?: string;
}

export class CreateExerciseDto {
  @ApiProperty({ description: '1 tot 120 tekens na trimmen; uniek onder de actieve oefeningen.' })
  @IsString()
  name!: string;
  @ApiPropertyOptional({ description: 'Platte tekst, hoogstens 10.000 tekens.' })
  @IsOptional()
  @IsString()
  instructions?: string;
  @ApiPropertyOptional({ type: [MuscleGroupInputDto], description: 'Hoogstens 12.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => MuscleGroupInputDto)
  muscleGroups?: MuscleGroupInputDto[];
  @ApiPropertyOptional({
    type: [String],
    description: 'Codes uit /training/classification; hoogstens 12.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  equipment?: string[];
}

export class UpdateExerciseDto {
  @ApiPropertyOptional() @IsOptional() @IsString() name?: string;
  @ApiPropertyOptional({ nullable: true, description: '`null` wist de instructies.' })
  @IsOptional()
  @IsString()
  instructions?: string | null;
  @ApiPropertyOptional({
    type: [MuscleGroupInputDto],
    description: 'Aanwezig betekent: vervang de hele set.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => MuscleGroupInputDto)
  muscleGroups?: MuscleGroupInputDto[];
  @ApiPropertyOptional({ type: [String], description: 'Aanwezig betekent: vervang de hele set.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  equipment?: string[];
}

export class ListExercisesQueryDto extends PageQueryDto {
  @ApiPropertyOptional({
    description: 'Zoektekst (hoogstens 100 tekens), op de genormaliseerde naam.',
  })
  @IsOptional()
  @IsString()
  q?: string;
  @ApiPropertyOptional({
    description: 'Kommagescheiden spiergroepcodes; binnen één parameter geldt "een van".',
  })
  @IsOptional()
  @IsString()
  muscleGroup?: string;
  @ApiPropertyOptional({
    description: 'Kommagescheiden materiaalcodes; binnen één parameter geldt "een van".',
  })
  @IsOptional()
  @IsString()
  equipment?: string;
  @ApiPropertyOptional({ enum: ['active', 'archived', 'all'], default: 'active' })
  @IsOptional()
  @IsIn(['active', 'archived', 'all'])
  status?: 'active' | 'archived' | 'all';
}

export class AlternativeItemDto {
  @ApiProperty() @IsUUID() alternativeExerciseId!: string;
  @ApiPropertyOptional({ nullable: true, description: 'Hoogstens 200 tekens.' })
  @IsOptional()
  @IsString()
  note?: string | null;
}

export class ReplaceAlternativesDto {
  @ApiProperty({
    type: [AlternativeItemDto],
    description: 'Hoogstens 10; de volgorde is de positie.',
  })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => AlternativeItemDto)
  items!: AlternativeItemDto[];
}

export class RegisterMediaDto {
  @ApiProperty() @IsString() filename!: string;
  @ApiProperty({ example: 'image/png' }) @IsString() contentType!: string;
  @ApiProperty({ description: 'Grootte in bytes.' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sizeBytes!: number;
  @ApiPropertyOptional({ description: 'Hoogstens 200 tekens.' })
  @IsOptional()
  @IsString()
  caption?: string;
}

export class UpdateMediaDto {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() caption?: string | null;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) position?: number;
}
