import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  type IdempotencyContext,
  Idempotent,
  IdempotencyKey,
} from '../../../infrastructure/idempotency.js';
import { RequiresModule, RequiresPermission } from '../../access-control/public/declarations.js';
import { PERMISSIONS as P } from '../../access-control/public/permissions.js';
import { type AuthContext, CurrentAuth } from '../../identity/public/auth-context.js';
import { AppointmentService } from '../application/appointment.service.js';
import {
  CreateAppointmentDto,
  ListAppointmentsQueryDto,
  ListOwnAppointmentsQueryDto,
  UpdateAppointmentDto,
} from './dto.js';

const uuid = () => new ParseUUIDPipe();

/**
 * Planning voor personeel (`/api/v1/scheduling/appointments`, D-114). Module `scheduling`, rechten
 * `scheduling.appointments.read|write`. Een afspraak of dossier van een andere onderneming is 404.
 */
@ApiTags('scheduling')
@ApiBearerAuth()
@ApiCookieAuth()
@RequiresModule('scheduling')
@Controller('scheduling/appointments')
export class AppointmentsController {
  constructor(private readonly appointments: AppointmentService) {}

  @RequiresPermission(P.schedulingAppointmentsWrite)
  @Idempotent()
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({
    description:
      'De nieuwe afspraak; 409 `appointment_overlap` als de klant op dat tijdstip al een afspraak heeft.',
  })
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreateAppointmentDto,
    @IdempotencyKey() idem: IdempotencyContext | undefined,
  ) {
    return (await this.appointments.create(auth.tenantId as string, auth.subject, dto, idem)).value;
  }

  @RequiresPermission(P.schedulingAppointmentsRead)
  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query() query: ListAppointmentsQueryDto) {
    return this.appointments.list(auth.tenantId as string, query);
  }

  @RequiresPermission(P.schedulingAppointmentsRead)
  @Get(':appointmentId')
  get(@CurrentAuth() auth: AuthContext, @Param('appointmentId', uuid()) id: string) {
    return this.appointments.get(auth.tenantId as string, id);
  }

  @RequiresPermission(P.schedulingAppointmentsWrite)
  @Patch(':appointmentId')
  @ApiOkResponse({
    description:
      'De gewijzigde afspraak; 409 `appointment_overlap` als de klant op het nieuwe tijdstip al een afspraak heeft.',
  })
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('appointmentId', uuid()) id: string,
    @Body() dto: UpdateAppointmentDto,
  ) {
    return this.appointments.update(auth.tenantId as string, auth.subject, id, dto);
  }

  @RequiresPermission(P.schedulingAppointmentsWrite)
  @Post(':appointmentId/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentAuth() auth: AuthContext, @Param('appointmentId', uuid()) id: string) {
    return this.appointments.transition(auth.tenantId as string, auth.subject, id, 'cancelled');
  }

  @RequiresPermission(P.schedulingAppointmentsWrite)
  @Post(':appointmentId/complete')
  @HttpCode(HttpStatus.OK)
  complete(@CurrentAuth() auth: AuthContext, @Param('appointmentId', uuid()) id: string) {
    return this.appointments.transition(auth.tenantId as string, auth.subject, id, 'completed');
  }
}

/**
 * De eigen afspraken van de klant (`/api/v1/scheduling/me/appointments`), alleen-lezen. Het dossier volgt uit de
 * sessie; er is geen `clientId` in pad of query en geen schrijfroute (PL-02, PL-03).
 */
@ApiTags('scheduling')
@ApiBearerAuth()
@ApiCookieAuth()
@RequiresModule('scheduling')
@Controller('scheduling/me/appointments')
export class SchedulingSelfController {
  constructor(private readonly appointments: AppointmentService) {}

  @RequiresPermission(P.schedulingSelfAppointments)
  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query() query: ListOwnAppointmentsQueryDto) {
    return this.appointments.listOwn(auth.tenantId as string, auth.subject, query);
  }
}
