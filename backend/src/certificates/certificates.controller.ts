import {
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  Param,
  ParseBoolPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AccessTokenGuard } from '../auth/access-token.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/require-permissions.decorator';
import { assertEmployeeInScope } from '../auth/data-scope';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateCertificateTemplateDto,
  GenerateCertificateDto,
  UpdateCertificateTemplateDto,
} from './dto/certificate.dto';
import { CertificatesService } from './certificates.service';

@Controller('certificates')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class CertificatesController {
  constructor(
    private readonly certificatesService: CertificatesService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('variables')
  @RequirePermissions('certificate.read')
  variables() {
    return this.certificatesService.listVariables();
  }

  @Get('templates')
  @RequirePermissions('certificate.read')
  templates(
    @CurrentUser() user: AuthenticatedUser,
    @Query('includeInactive', new DefaultValuePipe('false'), ParseBoolPipe)
    includeInactive: boolean,
  ) {
    return this.certificatesService.listTemplates(
      includeInactive && user.permissions.includes('certificate.manage'),
    );
  }

  @Post('templates')
  @RequirePermissions('certificate.manage')
  createTemplate(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCertificateTemplateDto,
  ) {
    return this.certificatesService.createTemplate(dto, user.id);
  }

  @Patch('templates/:id')
  @RequirePermissions('certificate.manage')
  updateTemplate(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateCertificateTemplateDto,
  ) {
    return this.certificatesService.updateTemplate(id, dto, user.id);
  }

  @Delete('templates/:id')
  @RequirePermissions('certificate.manage')
  deleteTemplate(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.certificatesService.deleteTemplate(id);
  }

  @Post('generate')
  @RequirePermissions('certificate.read')
  async generate(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: GenerateCertificateDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    // Attestation d'un employé de son périmètre seulement (organigramme).
    await assertEmployeeInScope(
      this.prisma,
      user,
      'certificate.read',
      dto.employeeId,
    );
    const pdf = await this.certificatesService.generate(dto);
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('Content-Length', pdf.buffer.length);
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${pdf.filename}"`,
    );
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(pdf.buffer);
  }
}
