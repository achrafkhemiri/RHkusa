import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProjectRulesController } from './project-rules.controller';
import { ProjectRulesService } from './project-rules.service';
import { ProjectTasksController } from './project-tasks.controller';
import { ProjectTasksService } from './project-tasks.service';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

@Module({
  imports: [AuthModule, NotificationsModule],
  // D'abord les routes fixes (« projects/my-work », « projects/rules ») avant « GET projects/:id ».
  controllers: [
    ProjectRulesController,
    ProjectTasksController,
    ProjectsController,
  ],
  providers: [ProjectsService, ProjectTasksService, ProjectRulesService],
})
export class ProjectsModule {}
