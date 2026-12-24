import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
import { EmployeeUpload, EmployeesService } from './employees.service';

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
  constructor(private readonly employeesService: EmployeesService) {}

  @Get('me')
  @RequirePermissions('employee.read')
  ownProfile(@CurrentUser() user: AuthenticatedUser) {
    return this.employeesService.ownProfile(user.id);
  }

  @Get()
  @RequirePermissions('employee.all.read')
  listEmployees() {
    return this.employeesService.listEmployees();
  }

  @Post()
  @RequirePermissions('employee.manage')
  createEmployee(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateEmployeeDto,
  ) {
    return this.employeesService.createEmployee(dto, user.id);
  }

  /** Listes déroulantes du formulaire (niveaux, spécialités, rôles, branches...). */
  @Get('reference-data')
  @RequirePermissions('employee.all.read')
  referenceData() {
    return this.employeesService.referenceData();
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
  getProfile(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.employeesService.getProfile(employeeId, user.id, {
      all: user.permissions.includes('employee.all.read'),
      contracts: user.permissions.includes('employee.contract.read'),
      documents: user.permissions.includes('employee.document.read'),
    });
  }

  @Patch(':employeeId')
  @RequirePermissions('employee.manage')
  updateEmployee(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateEmployeeDto,
  ) {
    return this.employeesService.updateEmployee(employeeId, dto, user.id);
  }

  @Delete(':employeeId')
  @RequirePermissions('employee.manage')
  deleteEmployee(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.employeesService.deleteEmployee(employeeId, user.id);
  }

  /** Remet le mot de passe initial : l'employé devra le changer à sa prochaine connexion. */
  @Post(':employeeId/reset-password')
  @RequirePermissions('employee.manage')
  resetPassword(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.employeesService.resetPassword(employeeId, user.id);
  }

  @Get(':employeeId/history')
  @RequirePermissions('employee.read')
  history(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.employeesService.listHistory(
      employeeId,
      user.id,
      user.permissions.includes('employee.all.read'),
    );
  }

  @Get(':employeeId/contracts')
  @RequirePermissions('employee.read')
  contracts(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.employeesService.listContracts(
      employeeId,
      user.id,
      user.permissions.includes('employee.contract.read'),
    );
  }

  @Post(':employeeId/contracts')
  @RequirePermissions('employee.contract.manage')
  createContract(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateEmploymentContractDto,
  ) {
    return this.employeesService.createContract(employeeId, dto, user.id);
  }

  @Patch(':employeeId/contracts/:contractId')
  @RequirePermissions('employee.contract.manage')
  updateContract(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @Param('contractId', new ParseUUIDPipe()) contractId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateEmploymentContractDto,
  ) {
    return this.employeesService.updateContract(
      employeeId,
      contractId,
      dto,
      user.id,
    );
  }

  @Delete(':employeeId/contracts/:contractId')
  @RequirePermissions('employee.contract.manage')
  deleteContract(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @Param('contractId', new ParseUUIDPipe()) contractId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.employeesService.deleteContract(
      employeeId,
      contractId,
      user.id,
    );
  }

  @Get(':employeeId/documents')
  @RequirePermissions('employee.read')
  documents(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.employeesService.listDocuments(
      employeeId,
      user.id,
      user.permissions.includes('employee.document.read'),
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
  uploadDocument(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: EmployeeUpload | undefined,
  ) {
    if (!file) {
      throw new BadRequestException('Select a document to upload');
    }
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
      user.permissions.includes('employee.document.read'),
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
  deleteDocument(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.employeesService.deleteDocument(
      employeeId,
      documentId,
      user.id,
    );
  }
}
