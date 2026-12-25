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
import {
  ArchiveProjectDto,
  CreateProjectDto,
  ListProjectsQueryDto,
  ProjectNameAvailabilityQueryDto,
  UpdateProjectDto,
} from './dto/project.dto';
import { ProjectsService } from './projects.service';

@Controller('projects')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Get()
  @RequirePermissions('project.read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListProjectsQueryDto,
  ) {
    return this.projectsService.list(user, query);
  }

  @Get('summary')
  @RequirePermissions('project.read')
  summary(@CurrentUser() user: AuthenticatedUser) {
    return this.projectsService.summary(user);
  }

  @Get('options')
  @RequirePermissions('project.read')
  options(@CurrentUser() user: AuthenticatedUser) {
    return this.projectsService.options(user);
  }

  @Get('name-availability')
  @RequirePermissions('project.manage')
  nameAvailability(@Query() query: ProjectNameAvailabilityQueryDto) {
    return this.projectsService.nameAvailability(query.name, query.excludeId);
  }

  @Get(':id')
  @RequirePermissions('project.read')
  findOne(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.projectsService.findOne(id, user);
  }

  @Post()
  @RequirePermissions('project.manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateProjectDto,
  ) {
    return this.projectsService.create(dto, user);
  }

  /** Project managers, or the project's Scrum Master / Product Owner (checked in the service). */
  @Patch(':id')
  @RequirePermissions('project.read')
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projectsService.update(id, dto, user);
  }

  @Post(':id/archive')
  @RequirePermissions('project.manage')
  archive(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ArchiveProjectDto,
  ) {
    return this.projectsService.archive(id, dto, user);
  }

  @Post(':id/restore')
  @RequirePermissions('project.manage')
  restore(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.projectsService.restore(id, user);
  }
}
