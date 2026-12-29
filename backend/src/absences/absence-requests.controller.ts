import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AccessTokenGuard } from '../auth/access-token.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/require-permissions.decorator';
import { AbsenceRequestsService } from './absence-requests.service';
import {
  AbsenceDayQueryDto,
  CreateAbsenceRequestDto,
  ReviewAbsenceRequestDto,
} from './dto/absence.dto';

/** Demandes d'absence de courte durée (Gestion des demandes), mêmes droits que les congés. */
@Controller('absences/requests')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class AbsenceRequestsController {
  constructor(private readonly requests: AbsenceRequestsService) {}

  /** Horaire du demandeur ce jour-là (créneaux, demi-journées). */
  @Get('day')
  @RequirePermissions('leave.request')
  day(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: AbsenceDayQueryDto,
  ) {
    return this.requests.day(user.id, query.date);
  }

  @Get('mine')
  @RequirePermissions('leave.read')
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.requests.mine(user);
  }

  @Get('to-approve')
  @RequirePermissions('leave.read')
  toApprove(@CurrentUser() user: AuthenticatedUser) {
    return this.requests.toApprove(user);
  }

  @Get()
  @RequirePermissions('leave.all.read')
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.requests.list(user);
  }

  @Post()
  @RequirePermissions('leave.request')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAbsenceRequestDto,
  ) {
    return this.requests.create(user.id, dto);
  }

  /** Le droit de décider dépend de l'étape du circuit (chef d'équipe, manager, RH…). */
  @Patch(':id/decision')
  @RequirePermissions('leave.read')
  decide(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReviewAbsenceRequestDto,
  ) {
    return this.requests.decide(id, user, dto);
  }

  @Patch(':id/cancel')
  @RequirePermissions('leave.request')
  cancel(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.requests.cancel(id, user);
  }
}
