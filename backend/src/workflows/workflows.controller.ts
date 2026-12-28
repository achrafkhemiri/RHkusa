import {
  Body,
  Controller,
  Get,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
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

  /** Circuits généraux, ou ceux d'une entreprise (?companyId=…) avec ce qu'elle hérite. */
  @Get()
  list(
    @Query('companyId', new ParseUUIDPipe({ optional: true }))
    companyId?: string,
  ) {
    return this.workflows.listConfigs(companyId ?? null);
  }

  /** Rôles proposés comme étapes (Rôles et permissions). */
  @Get('roles')
  roles(
    @Query('companyId', new ParseUUIDPipe({ optional: true }))
    companyId?: string,
  ) {
    return this.workflows.availableSteps(companyId ?? null);
  }

  @Put()
  save(@Body() dto: SaveWorkflowDto) {
    return this.workflows.saveChain(
      dto.requestType,
      dto.subTypeCode ?? null,
      dto.steps,
      dto.companyId ?? null,
    );
  }

  @Post('reset')
  reset(@Body() dto: ResetWorkflowDto) {
    return this.workflows.resetChain(
      dto.requestType,
      dto.subTypeCode ?? null,
      dto.companyId ?? null,
    );
  }
}
