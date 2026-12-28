import {
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  Param,
  ParseIntPipe,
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
import { CalendarEventDto } from './dto/calendar.dto';
import { LeavePlanningService } from './leave-planning.service';

const thisYear = () => String(new Date().getFullYear());
const thisMonth = () => String(new Date().getMonth() + 1);

/** Calendrier des congés : planning du mois, calendrier d'une demande à valider, événements. */
@Controller('leaves')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class LeavePlanningController {
  constructor(private readonly planning: LeavePlanningService) {}

  @Get('planning')
  @RequirePermissions('leave.read')
  month(
    @CurrentUser() user: AuthenticatedUser,
    @Query('year', new DefaultValuePipe(thisYear()), ParseIntPipe) year: number,
    @Query('month', new DefaultValuePipe(thisMonth()), ParseIntPipe)
    month: number,
  ) {
    return this.planning.planning(user, year, month);
  }

  /** RH ou valideur de l'étape en cours (vérifié par le service). */
  @Get('requests/:id/review-calendar')
  @RequirePermissions('leave.read')
  reviewCalendar(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('year') year?: string,
    @Query('month') month?: string,
  ) {
    return this.planning.reviewCalendar(
      id,
      user,
      year ? Number(year) : undefined,
      month ? Number(month) : undefined,
    );
  }

  @Get('events')
  @RequirePermissions('leave.read')
  events(
    @CurrentUser() user: AuthenticatedUser,
    @Query('year', new DefaultValuePipe(thisYear()), ParseIntPipe) year: number,
    @Query('month', new DefaultValuePipe(thisMonth()), ParseIntPipe)
    month: number,
  ) {
    return this.planning.listEvents(year, month, user);
  }

  /** Mois d'un événement visible par l'utilisateur (ouvrir le calendrier depuis une notification). */
  @Get('events/:id/month')
  @RequirePermissions('leave.read')
  locateEvent(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.planning.locateEvent(id, user);
  }

  /** Branches, départements, équipes et employés, pour choisir le public d'un événement. */
  @Get('events/audiences')
  @RequirePermissions('leave.event.manage')
  audiences(@CurrentUser() user: AuthenticatedUser) {
    return this.planning.audiences(user);
  }

  @Post('events')
  @RequirePermissions('leave.event.manage')
  createEvent(
    @Body() dto: CalendarEventDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.planning.createEvent(dto, user);
  }

  @Patch('events/:id')
  @RequirePermissions('leave.event.manage')
  updateEvent(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CalendarEventDto,
  ) {
    return this.planning.updateEvent(id, dto);
  }

  @Delete('events/:id')
  @RequirePermissions('leave.event.manage')
  deleteEvent(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.planning.deleteEvent(id);
  }
}
