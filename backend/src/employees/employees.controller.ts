import {
  BadRequestException,
  Body,
  ForbiddenException,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { createReadStream } from 'node:fs';
import type { Response } from 'express';
import { AccessTokenGuard } from '../auth/access-token.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/require-permissions.decorator';
import {
  CreateEmployeeDto,
  CreateEmploymentContractDto,
  CreateReferenceValueDto,
  REFERENCE_KINDS,
  ReferenceKind,
  UpdateEmployeeDto,
  UpdateEmploymentContractDto,
  IdentityAvailabilityQueryDto,
  UsernameAvailabilityQueryDto,
  UsernameSuggestionQueryDto,
} from './dto/employee.dto';
import { UpdateEmployeeInterimsDto } from './dto/employee-interim.dto';
import { EmployeeUpload, EmployeesService } from './employees.service';
import { JobSheetsService } from '../job-sheets/job-sheets.service';

const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024;
const allowedMimeTypes = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

@Controller('employees')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class EmployeesController {
  constructor(
    private readonly employeesService: EmployeesService,
    private readonly jobSheets: JobSheetsService,
  ) {}

  @Get('me')
  @RequirePermissions('employee.read')
  ownProfile(@CurrentUser() user: AuthenticatedUser) {
    return this.employeesService.ownProfile(user.id);
  }

  @Get()
  @RequirePermissions('employee.all.read')
  listEmployees(@CurrentUser() user: AuthenticatedUser) {
    return this.employeesService.listEmployees(user);
  }

  @Post()
  @RequirePermissions('employee.manage')
  async createEmployee(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateEmployeeDto,
  ) {
    const { jobSheetIds = [], ...employee } = dto;
    await this.employeesService.assertPlacementReach(user, employee);
    // Étape facultative « Affectation des fiches » : vérifiée avant de créer l'employé.
    if (jobSheetIds.length) {
      if (!user.permissions.includes('jobsheet.manage')) {
        throw new ForbiddenException(
          'Vous n’avez pas le droit d’attribuer des fiches fonctionnelles.',
        );
      }
      await this.jobSheets.assertAssignable(jobSheetIds);
    }
    const created = await this.employeesService.createEmployee(
      employee,
      user.id,
    );
    if (jobSheetIds.length) {
      await this.jobSheets.setEmployeeSheets(user, created.id, jobSheetIds);
    }
    return created;
  }

  /** Listes déroulantes du formulaire (niveaux, spécialités, rôles, branches...). */
  @Get('reference-data')
  @RequirePermissions('employee.all.read')
  referenceData(@CurrentUser() user: AuthenticatedUser) {
    return this.employeesService.referenceData(user);
  }

  /** Ajoute une valeur à une liste du formulaire (ex. un nouvel établissement). */
  @Post('reference-data/:kind')
  @RequirePermissions('employee.manage')
  createReferenceValue(
    @Param('kind') kind: string,
    @Body() dto: CreateReferenceValueDto,
  ) {
    if (!(REFERENCE_KINDS as readonly string[]).includes(kind)) {
      throw new BadRequestException('Unknown reference list');
    }
    return this.employeesService.createReferenceValue(
      kind as ReferenceKind,
      dto,
    );
  }

  /** Nom d'utilisateur proposé à partir du nom et du prénom (nom.prenom). */
  @Get('username-suggestion')
  @RequirePermissions('employee.manage')
  suggestUsername(@Query() query: UsernameSuggestionQueryDto) {
    return this.employeesService.suggestUsername(
      query.firstName,
      query.lastName,
    );
  }

  @Get('username-availability')
  @RequirePermissions('employee.manage')
  usernameAvailability(@Query() query: UsernameAvailabilityQueryDto) {
    return this.employeesService.usernameAvailability(
      query.username,
      query.employeeId,
    );
  }

  /** CIN, e-mail, téléphone et nom d'utilisateur déjà utilisés : vérifiés dès l'étape « Identité ». */
  @Get('identity-availability')
  @RequirePermissions('employee.manage')
  identityAvailability(@Query() query: IdentityAvailabilityQueryDto) {
    return this.employeesService.identityAvailability(query);
  }

  @Get(':employeeId')
  @RequirePermissions('employee.read')
  async getProfile(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.employeesService.getProfile(
      employeeId,
      user.id,
      await this.employeesService.profileAccess(user, employeeId),
    );
  }

  @Patch(':employeeId')
  @RequirePermissions('employee.manage')
  async updateEmployee(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateEmployeeDto,
  ) {
    await this.employeesService.assertReach(
      user,
      'employee.manage',
      employeeId,
    );
    await this.employeesService.assertPlacementReach(user, dto, employeeId);
    return this.employeesService.updateEmployee(employeeId, dto, user.id);
  }

  @Delete(':employeeId')
  @RequirePermissions('employee.manage')
  async deleteEmployee(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.employeesService.assertReach(
      user,
      'employee.manage',
      employeeId,
    );
    return this.employeesService.deleteEmployee(employeeId, user.id);
  }

  /**
   * Binômes d'intérim de l'employé (liste complète, [] : aucun) : chaque relation est
   * réciproque et apparaît aussi dans le profil du collègue.
   */
  @Put(':employeeId/interims')
  @RequirePermissions('employee.manage')
  async setInterims(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateEmployeeInterimsDto,
  ) {
    await this.employeesService.assertReach(
      user,
      'employee.manage',
      employeeId,
    );
    return this.employeesService.setInterims(
      employeeId,
      dto.interimEmployeeIds,
      user,
    );
  }

  /** Remet le mot de passe initial : l'employé devra le changer à sa prochaine connexion. */
  @Post(':employeeId/reset-password')
  @RequirePermissions('employee.manage')
  async resetPassword(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.employeesService.assertReach(
      user,
      'employee.manage',
      employeeId,
    );
    return this.employeesService.resetPassword(employeeId, user.id);
  }

  @Get(':employeeId/history')
  @RequirePermissions('employee.read')
  async history(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.employeesService.listHistory(
      employeeId,
      user.id,
      await this.employeesService.canReach(
        user,
        'employee.all.read',
        employeeId,
      ),
    );
  }

  @Get(':employeeId/contracts')
  @RequirePermissions('employee.read')
  async contracts(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.employeesService.listContracts(
      employeeId,
      user.id,
      await this.employeesService.canReach(
        user,
        'employee.contract.read',
        employeeId,
      ),
    );
  }

  @Post(':employeeId/contracts')
  @RequirePermissions('employee.contract.manage')
  async createContract(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateEmploymentContractDto,
  ) {
    await this.employeesService.assertReach(
      user,
      'employee.contract.manage',
      employeeId,
    );
    return this.employeesService.createContract(employeeId, dto, user.id);
  }

  @Patch(':employeeId/contracts/:contractId')
  @RequirePermissions('employee.contract.manage')
  async updateContract(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @Param('contractId', new ParseUUIDPipe()) contractId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateEmploymentContractDto,
  ) {
    await this.employeesService.assertReach(
      user,
      'employee.contract.manage',
      employeeId,
    );
    return this.employeesService.updateContract(
      employeeId,
      contractId,
      dto,
      user.id,
    );
  }

  @Delete(':employeeId/contracts/:contractId')
  @RequirePermissions('employee.contract.manage')
  async deleteContract(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @Param('contractId', new ParseUUIDPipe()) contractId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.employeesService.assertReach(
      user,
      'employee.contract.manage',
      employeeId,
    );
    return this.employeesService.deleteContract(
      employeeId,
      contractId,
      user.id,
    );
  }

  @Get(':employeeId/documents')
  @RequirePermissions('employee.read')
  async documents(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.employeesService.listDocuments(
      employeeId,
      user.id,
      await this.employeesService.canReach(
        user,
        'employee.document.read',
        employeeId,
      ),
    );
  }

  @Post(':employeeId/documents')
  @RequirePermissions('employee.document.manage')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_DOCUMENT_SIZE, files: 1 },
      fileFilter: (_request, file, callback) => {
        if (!allowedMimeTypes.has(file.mimetype)) {
          callback(
            new BadRequestException(
              'Only PDF, JPEG, PNG and DOCX documents are accepted',
            ),
            false,
          );
          return;
        }
        callback(null, true);
      },
    }),
  )
  async uploadDocument(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: EmployeeUpload | undefined,
  ) {
    if (!file) {
      throw new BadRequestException('Select a document to upload');
    }
    await this.employeesService.assertReach(
      user,
      'employee.document.manage',
      employeeId,
    );
    return this.employeesService.uploadDocument(employeeId, user.id, file);
  }

  @Get(':employeeId/documents/:documentId/download')
  @RequirePermissions('employee.read')
  async downloadDocument(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.employeesService.documentFile(
      employeeId,
      documentId,
      user.id,
      await this.employeesService.canReach(
        user,
        'employee.document.read',
        employeeId,
      ),
    );
    const encodedName = encodeURIComponent(file.originalName).replace(
      /['()*]/g,
      (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
    );
    response.setHeader('Content-Type', file.mimeType);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodedName}`,
    );
    return new StreamableFile(createReadStream(file.path));
  }

  @Delete(':employeeId/documents/:documentId')
  @RequirePermissions('employee.document.manage')
  async deleteDocument(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.employeesService.assertReach(
      user,
      'employee.document.manage',
      employeeId,
    );
    return this.employeesService.deleteDocument(
      employeeId,
      documentId,
      user.id,
    );
  }
}
