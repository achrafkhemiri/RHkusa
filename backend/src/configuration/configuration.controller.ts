import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AccessTokenGuard } from '../auth/access-token.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/require-permissions.decorator';
import type { ReferenceKind } from '../employees/dto/employee.dto';
import {
  CreateHolidayDto,
  CreateReferenceItemDto,
  SetScheduleActiveDto,
  UpdateHolidayDto,
  UpdateReferenceItemDto,
  WorkScheduleDto,
} from './dto/configuration.dto';
import { CONFIG_MANAGE } from './configuration.permissions';
import {
  REFERENCE_KINDS,
  ReferenceDataService,
} from './reference-data.service';
import { WorkCalendarService } from './work-calendar.service';

function referenceKind(kind: string): ReferenceKind {
  if (!(REFERENCE_KINDS as readonly string[]).includes(kind)) {
    throw new BadRequestException('Liste de référence inconnue.');
  }
  return kind as ReferenceKind;
}

/** Section « Configuration », réservée à l'administrateur (permission config.manage). */
@Controller('configuration')
@UseGuards(AccessTokenGuard, PermissionsGuard)
@RequirePermissions(CONFIG_MANAGE)
export class ConfigurationController {
  constructor(
    private readonly referenceData: ReferenceDataService,
    private readonly calendar: WorkCalendarService,
  ) {}

  // ─── Données de référence ───────────────────────────────────────────────────

  @Get('reference/:kind')
  listReference(@Param('kind') kind: string) {
    return this.referenceData.list(referenceKind(kind));
  }

  @Post('reference/:kind')
  createReference(
    @Param('kind') kind: string,
    @Body() dto: CreateReferenceItemDto,
  ) {
    return this.referenceData.create(referenceKind(kind), dto);
  }

  @Patch('reference/:kind/:id')
  updateReference(
    @Param('kind') kind: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateReferenceItemDto,
  ) {
    return this.referenceData.update(referenceKind(kind), id, dto);
  }

  @Delete('reference/:kind/:id')
  deleteReference(
    @Param('kind') kind: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.referenceData.remove(referenceKind(kind), id);
  }

  // ─── Jours fériés ───────────────────────────────────────────────────────────

  @Get('holidays')
  listHolidays() {
    return this.calendar.listHolidays();
  }

  @Post('holidays')
  createHoliday(@Body() dto: CreateHolidayDto) {
    return this.calendar.createHoliday(dto);
  }

  @Patch('holidays/:id')
  updateHoliday(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateHolidayDto,
  ) {
    return this.calendar.updateHoliday(id, dto);
  }

  @Delete('holidays/:id')
  deleteHoliday(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.calendar.deleteHoliday(id);
  }

  // ─── Plan d'horaire ─────────────────────────────────────────────────────────

  @Get('work-schedules')
  listSchedules() {
    return this.calendar.listSchedules();
  }

  /** Entreprises auxquelles on peut attribuer un horaire (jours de repos propres). */
  @Get('companies')
  listCompanies() {
    return this.calendar.listCompanies();
  }

  /** Organisation (entreprises > … > employés) pour affecter un horaire spécifique. */
  @Get('work-schedules/people')
  schedulePeople() {
    return this.calendar.schedulePeople();
  }

  @Post('work-schedules')
  createSchedule(@Body() dto: WorkScheduleDto) {
    return this.calendar.createSchedule(dto);
  }

  @Put('work-schedules/:id')
  updateSchedule(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: WorkScheduleDto,
  ) {
    return this.calendar.updateSchedule(id, dto);
  }

  @Patch('work-schedules/:id/active')
  setScheduleActive(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SetScheduleActiveDto,
  ) {
    return this.calendar.setScheduleActive(id, dto.isActive);
  }

  @Delete('work-schedules/:id')
  deleteSchedule(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.calendar.deleteSchedule(id);
  }
}
