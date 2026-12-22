import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AccessTokenGuard } from '../auth/access-token.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../auth/require-permissions.decorator';
import { CONFIG_MANAGE } from '../configuration/configuration.permissions';
import { ProjectRulesDto } from './dto/project-rules.dto';
import { ProjectRulesService } from './project-rules.service';

@Controller()
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class ProjectRulesController {
  constructor(private readonly rules: ProjectRulesService) {}

  /** Règle applicable, pour adapter le formulaire de projet. */
  @Get('projects/rules')
  @RequireAnyPermission('project.read', 'project.manage', 'project.self')
  forCompany(@Query('companyId') companyId?: string) {
    return this.rules.forCompany(companyId || null);
  }

  @Get('configuration/project-rules')
  @RequirePermissions(CONFIG_MANAGE)
  overview() {
    return this.rules.overview();
  }

  @Put('configuration/project-rules')
  @RequirePermissions(CONFIG_MANAGE)
  save(@Body() dto: ProjectRulesDto) {
    return this.rules.save(dto);
  }

  @Delete('configuration/project-rules/:companyId')
  @RequirePermissions(CONFIG_MANAGE)
  reset(@Param('companyId', new ParseUUIDPipe()) companyId: string) {
    return this.rules.resetCompany(companyId);
  }
}
