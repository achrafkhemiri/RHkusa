import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProjectTasksController } from './project-tasks.controller';
import { ProjectTasksService } from './project-tasks.service';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

@Module({
  imports: [AuthModule, NotificationsModule],
  // Les tâches d'abord : « GET projects/my-work » doit passer avant « GET projects/:id ».
  controllers: [ProjectTasksController, ProjectsController],
  providers: [ProjectsService, ProjectTasksService],
})
export class ProjectsModule {}
