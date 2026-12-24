import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
import { CertificateRequestsService } from './certificate-requests.service';
import {
  CreateCertificateRequestDto,
  ReviewCertificateRequestDto,
} from './dto/certificate.dto';

/** Demandes d'attestation (Gestion des demandes). */
@Controller('certificates/requests')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class CertificateRequestsController {
  constructor(private readonly requests: CertificateRequestsService) {}

  @Get('types')
  @RequirePermissions('certificate.request')
  types() {
    return this.requests.requestTypes();
  }

  @Get('mine')
  @RequirePermissions('certificate.request')
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.requests.mine(user);
  }

  @Get('to-approve')
  @RequirePermissions('certificate.request')
  toApprove(@CurrentUser() user: AuthenticatedUser) {
    return this.requests.toApprove(user);
  }

  /** Toutes les demandes : lecture seule (certificate.read) ou gestion (qui l'inclut). */
  @Get()
  @RequirePermissions('certificate.read')
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.requests.list(user);
  }

  @Post()
  @RequirePermissions('certificate.request')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCertificateRequestDto,
  ) {
    return this.requests.create(user.id, dto);
  }

  /** Le droit de décider dépend de l'étape (chef d'équipe, manager, RH, admin). */
  @Patch(':id/decision')
  @RequirePermissions('certificate.request')
  decide(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReviewCertificateRequestDto,
  ) {
    return this.requests.decide(id, user, dto);
  }

  @Patch(':id/cancel')
  @RequirePermissions('certificate.request')
  cancel(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.requests.cancel(id, user.id);
  }

  @Get(':id/pdf')
  @RequirePermissions('certificate.request')
  async pdf(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const pdf = await this.requests.pdf(id, user);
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
