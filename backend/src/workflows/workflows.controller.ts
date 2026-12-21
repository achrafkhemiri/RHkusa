import { Body, Controller, Get, Post, Put, UseGuards } from '@nestjs/common';
import { AccessTokenGuard } from '../auth/access-token.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/require-permissions.decorator';
import { CONFIG_MANAGE } from '../configuration/configuration.permissions';
import { ResetWorkflowDto, SaveWorkflowDto } from './dto/workflow.dto';
import { WorkflowsService } from './workflows.service';

/** Configuration › Workflows de validation (administrateur). */
@Controller('configuration/workflows')
@UseGuards(AccessTokenGuard, PermissionsGuard)
@RequirePermissions(CONFIG_MANAGE)
export class WorkflowsController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Get()
  list() {
    return this.workflows.listConfigs();
  }

  @Put()
  save(@Body() dto: SaveWorkflowDto) {
    return this.workflows.saveChain(
      dto.requestType,
      dto.subTypeCode ?? null,
      dto.roles,
    );
  }

  @Post('reset')
  reset(@Body() dto: ResetWorkflowDto) {
    return this.workflows.resetChain(dto.requestType, dto.subTypeCode ?? null);
  }
}
