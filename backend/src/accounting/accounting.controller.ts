import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AccessTokenGuard } from '../auth/access-token.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/require-permissions.decorator';
import {
  CreateAccountDto,
  CreateFinancialMovementDto,
  CreateJournalDto,
  CreateJournalEntryDto,
  UpdateAccountDto,
  UpdateJournalDto,
} from './dto/accounting.dto';
import { AccountingService } from './accounting.service';

@Controller('accounting')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class AccountingController {
  constructor(private readonly accountingService: AccountingService) {}

  @Get('accounts')
  @RequirePermissions('accounting.read')
  accounts() {
    return this.accountingService.listAccounts();
  }

  @Post('accounts')
  @RequirePermissions('accounting.manage')
  createAccount(@Body() dto: CreateAccountDto) {
    return this.accountingService.createAccount(dto);
  }

  @Patch('accounts/:id')
  @RequirePermissions('accounting.manage')
  updateAccount(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateAccountDto,
  ) {
    return this.accountingService.updateAccount(id, dto);
  }

  @Get('journals')
  @RequirePermissions('accounting.read')
  journals() {
    return this.accountingService.listJournals();
  }

  @Post('journals')
  @RequirePermissions('accounting.manage')
  createJournal(@Body() dto: CreateJournalDto) {
    return this.accountingService.createJournal(dto);
  }

  @Patch('journals/:id')
  @RequirePermissions('accounting.manage')
  updateJournal(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateJournalDto,
  ) {
    return this.accountingService.updateJournal(id, dto);
  }

  @Get('entries')
  @RequirePermissions('accounting.read')
  entries() {
    return this.accountingService.listEntries();
  }

  @Post('entries')
  @RequirePermissions('accounting.manage')
  createEntry(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateJournalEntryDto,
  ) {
    return this.accountingService.createEntry(dto, user.id);
  }

  @Post('entries/:id/post')
  @RequirePermissions('accounting.manage')
  postEntry(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.accountingService.postEntry(id, user.id);
  }

  @Delete('entries/:id')
  @RequirePermissions('accounting.manage')
  deleteDraftEntry(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.accountingService.deleteDraftEntry(id);
  }

  @Get('movements')
  @RequirePermissions('accounting.read')
  movements() {
    return this.accountingService.listMovements();
  }

  @Post('movements')
  @RequirePermissions('accounting.manage')
  createMovement(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateFinancialMovementDto,
  ) {
    return this.accountingService.createMovement(dto, user.id);
  }
}
