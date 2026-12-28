import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { AccessTokenGuard } from '../auth/access-token.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/require-permissions.decorator';
import {
  CertificateRequestsService,
  MAX_SIGNED_PDF_SIZE,
  type SignedCertificateUpload,
} from './certificate-requests.service';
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

  /** Attestation avant signature, pour le valideur de l'étape en cours. */
  @Get(':id/draft-pdf')
  @RequirePermissions('certificate.request')
  async draftPdf(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return this.sendPdf(response, await this.requests.draftPdf(id, user));
  }

  /** Dépôt de l'attestation signée, avant l'accord final. */
  @Post(':id/signed-pdf')
  @RequirePermissions('certificate.request')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_SIGNED_PDF_SIZE, files: 1 },
      fileFilter: (_request, file, callback) => {
        if (file.mimetype !== 'application/pdf') {
          callback(
            new BadRequestException('Seuls les fichiers PDF sont acceptés.'),
            false,
          );
          return;
        }
        callback(null, true);
      },
    }),
  )
  uploadSigned(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: SignedCertificateUpload | undefined,
  ) {
    if (!file) {
      throw new BadRequestException('Déposez l’attestation signée (PDF).');
    }
    return this.requests.uploadSigned(id, user, file);
  }

  @Get(':id/pdf')
  @RequirePermissions('certificate.request')
  async pdf(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return this.sendPdf(response, await this.requests.pdf(id, user));
  }

  private sendPdf(
    response: Response,
    pdf: { buffer: Buffer; filename: string },
  ): StreamableFile {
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
