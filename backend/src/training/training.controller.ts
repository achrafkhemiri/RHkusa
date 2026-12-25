import {
  Body,
  Controller,
  Delete,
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
import {
  ArchiveCourseDto,
  CategoryDto,
  CourseDto,
  CreateCourseRequestDto,
  DecideCourseRequestDto,
  EnrollmentScopeQueryDto,
  EnrollUsersDto,
  ListCoursesQueryDto,
  RequestScopeQueryDto,
  FollowUpDto,
  RestoreCourseDto,
  UpdateEnrollmentStatusDto,
  UpdateProgressDto,
} from './dto/training.dto';
import { TrainingService } from './training.service';

const uuid = new ParseUUIDPipe();

@Controller('training')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class TrainingController {
  constructor(private readonly training: TrainingService) {}

  @Get('overview')
  @RequirePermissions('training.read')
  overview(@CurrentUser() user: AuthenticatedUser) {
    return this.training.overview(user);
  }

  @Get('options')
  @RequirePermissions('training.all.read')
  options(@CurrentUser() user: AuthenticatedUser) {
    return this.training.options(user);
  }

  // ── Categories ──

  @Get('categories')
  @RequirePermissions('training.read')
  categories() {
    return this.training.listCategories();
  }

  @Post('categories')
  @RequirePermissions('training.manage')
  createCategory(@Body() dto: CategoryDto) {
    return this.training.createCategory(dto);
  }

  @Patch('categories/:id')
  @RequirePermissions('training.manage')
  updateCategory(@Param('id', uuid) id: string, @Body() dto: CategoryDto) {
    return this.training.updateCategory(id, dto);
  }

  @Delete('categories/:id')
  @RequirePermissions('training.manage')
  deleteCategory(@Param('id', uuid) id: string) {
    return this.training.deleteCategory(id);
  }

  // ── Courses ──

  @Get('courses')
  @RequirePermissions('training.read')
  courses(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListCoursesQueryDto,
  ) {
    return this.training.listCourses(user, query.archived === true);
  }

  @Get('courses/:id')
  @RequirePermissions('training.read')
  course(
    @Param('id', uuid) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.training.getCourse(id, user);
  }

  @Post('courses')
  @RequirePermissions('training.manage')
  createCourse(@CurrentUser() user: AuthenticatedUser, @Body() dto: CourseDto) {
    return this.training.createCourse(dto, user);
  }

  @Patch('courses/:id')
  @RequirePermissions('training.manage')
  updateCourse(
    @Param('id', uuid) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CourseDto,
  ) {
    return this.training.updateCourse(id, dto, user);
  }

  @Post('courses/:id/archive')
  @RequirePermissions('training.manage')
  archiveCourse(
    @Param('id', uuid) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ArchiveCourseDto,
  ) {
    return this.training.archiveCourse(id, dto.reason, dto.comment, user);
  }

  @Post('courses/:id/restore')
  @RequirePermissions('training.manage')
  restoreCourse(
    @Param('id', uuid) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RestoreCourseDto,
  ) {
    return this.training.restoreCourse(id, dto.comment, user);
  }

  /** Seulement pour une formation sans inscription ni demande (sinon : archiver). */
  @Delete('courses/:id')
  @RequirePermissions('training.manage')
  deleteCourse(@Param('id', uuid) id: string) {
    return this.training.deleteCourse(id);
  }

  /** « S'inscrire » depuis le catalogue (formation en inscription libre). */
  @Post('courses/:id/self-enroll')
  @RequirePermissions('training.read')
  selfEnroll(
    @Param('id', uuid) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.training.selfEnroll(id, user);
  }

  @Post('courses/:id/enrollments')
  @RequirePermissions('training.manage')
  enrollUsers(
    @Param('id', uuid) id: string,
    @Body() dto: EnrollUsersDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.training.enrollUsers(id, dto.userIds, user);
  }

  @Post('courses/:id/enroll-audience')
  @RequirePermissions('training.manage')
  enrollAudience(
    @Param('id', uuid) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.training.enrollAudience(id, user);
  }

  /** « Mon équipe » : membres encadrés (chef d'équipe / manager de département). */
  @Get('team')
  @RequirePermissions('training.read')
  team(@CurrentUser() user: AuthenticatedUser) {
    return this.training.team(user);
  }

  // ── Enrollments ──

  @Get('enrollments')
  @RequirePermissions('training.read')
  enrollments(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: EnrollmentScopeQueryDto,
  ) {
    return this.training.listEnrollments(user, query.scope);
  }

  @Patch('enrollments/:id/status')
  @RequirePermissions('training.manage')
  updateEnrollmentStatus(
    @Param('id', uuid) id: string,
    @Body() dto: UpdateEnrollmentStatusDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.training.updateEnrollmentStatus(id, dto.status, user);
  }

  @Patch('enrollments/:id/progress')
  @RequirePermissions('training.read')
  updateProgress(
    @Param('id', uuid) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProgressDto,
  ) {
    return this.training.updateProgress(id, dto.watchedPercent, user);
  }

  // ── Requests ──

  @Get('requests')
  @RequirePermissions('training.read')
  requests(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: RequestScopeQueryDto,
  ) {
    return this.training.listRequests(user, query.scope);
  }

  @Get('requests/history')
  @RequirePermissions('training.all.read')
  history(@CurrentUser() user: AuthenticatedUser) {
    return this.training.history(user);
  }

  @Post('requests')
  @RequirePermissions('training.read')
  createRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCourseRequestDto,
  ) {
    return this.training.createRequest(dto, user);
  }

  @Post('requests/:id/cancel')
  @RequirePermissions('training.read')
  cancelRequest(
    @Param('id', uuid) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.training.cancelRequest(id, user);
  }

  /** Le droit de décider dépend de l'étape en cours (vérifié par le service). */
  @Patch('requests/:id/decision')
  @RequirePermissions('training.read')
  decideRequest(
    @Param('id', uuid) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: DecideCourseRequestDto,
  ) {
    return this.training.decideRequest(id, dto, user);
  }

  /** « Hors catalogue » : demandes, suivi et budget (RH). */
  @Get('external')
  @RequirePermissions('training.all.read')
  externalTrainings(@CurrentUser() user: AuthenticatedUser) {
    return this.training.externalTrainings(user);
  }

  @Patch('requests/:id/follow-up')
  @RequirePermissions('training.manage')
  updateFollowUp(
    @Param('id', uuid) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: FollowUpDto,
  ) {
    return this.training.updateFollowUp(id, dto, user);
  }
}
