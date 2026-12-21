import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AccessTokenGuard } from '../auth/access-token.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequireAnyPermission } from '../auth/require-permissions.decorator';
import {
  CreateProjectTaskDto,
  UpdateProjectTaskDto,
  UpdateProjectTaskStatusDto,
} from './dto/project-task.dto';
import { ProjectTasksService } from './project-tasks.service';

const PROJECT_ACCESS = ['project.self', 'project.read', 'project.manage'];

/**
 * Tâches des projets. `project.self` (tout employé actif), `project.read` ou `project.manage` suffit : le service vérifie
 * l'appartenance au projet et le rôle (Scrum Master / Product Owner) ou `project.manage`.
 */
@Controller('projects')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class ProjectTasksController {
  constructor(private readonly tasks: ProjectTasksService) {}

  @Get('my-work')
  @RequireAnyPermission(...PROJECT_ACCESS)
  myWork(@CurrentUser() user: AuthenticatedUser) {
    return this.tasks.myWork(user);
  }

  @Get(':projectId/tasks')
  @RequireAnyPermission(...PROJECT_ACCESS)
  list(
    @Param('projectId') projectId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.tasks.list(projectId, user);
  }

  @Post(':projectId/tasks')
  @RequireAnyPermission(...PROJECT_ACCESS)
  create(
    @Param('projectId') projectId: string,
    @Body() dto: CreateProjectTaskDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.tasks.create(projectId, dto, user);
  }

  @Patch('tasks/:taskId')
  @RequireAnyPermission(...PROJECT_ACCESS)
  update(
    @Param('taskId') taskId: string,
    @Body() dto: UpdateProjectTaskDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.tasks.update(taskId, dto, user);
  }

  @Patch('tasks/:taskId/status')
  @RequireAnyPermission(...PROJECT_ACCESS)
  updateStatus(
    @Param('taskId') taskId: string,
    @Body() dto: UpdateProjectTaskStatusDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.tasks.updateStatus(taskId, dto, user);
  }

  @Delete('tasks/:taskId')
  @RequireAnyPermission(...PROJECT_ACCESS)
  remove(
    @Param('taskId') taskId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.tasks.remove(taskId, user);
  }
}
