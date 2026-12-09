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
import { createReadStream } from 'node:fs';
import type { Response } from 'express';
import { AccessTokenGuard } from '../auth/access-token.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/require-permissions.decorator';
import {
  CreateLegalDeadlineDto,
  CreateLegalRecordDto,
  UpdateLegalDeadlineDto,
  UpdateLegalRecordDto,
} from './dto/legal.dto';
import { LegalService, LegalUpload } from './legal.service';

const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024;

@Controller('legal')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class LegalController {
  constructor(private readonly legalService: LegalService) {}

  @Get('records')
  @RequirePermissions('legal.read')
  records() {
    return this.legalService.listRecords();
  }

  @Post('records')
  @RequirePermissions('legal.manage')
  createRecord(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateLegalRecordDto,
  ) {
    return this.legalService.createRecord(dto, user.id);
  }

  @Patch('records/:id')
  @RequirePermissions('legal.manage')
  updateRecord(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateLegalRecordDto,
  ) {
    return this.legalService.updateRecord(id, dto);
  }

  @Get('deadlines')
  @RequirePermissions('legal.read')
  deadlines() {
    return this.legalService.listDeadlines();
  }

  @Post('deadlines')
  @RequirePermissions('legal.manage')
  createDeadline(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateLegalDeadlineDto,
  ) {
    return this.legalService.createDeadline(dto, user.id);
  }

  @Patch('deadlines/:id')
  @RequirePermissions('legal.manage')
  updateDeadline(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateLegalDeadlineDto,
  ) {
    return this.legalService.updateDeadline(id, dto);
  }

  @Post('records/:recordId/documents')
  @RequirePermissions('legal.manage')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_DOCUMENT_SIZE, files: 1 },
      fileFilter: (_request, file, callback) => {
        if (file.mimetype !== 'application/pdf') {
          callback(
            new BadRequestException('Only PDF documents are accepted'),
            false,
          );
          return;
        }
        callback(null, true);
      },
    }),
  )
  uploadDocument(
    @Param('recordId', new ParseUUIDPipe()) recordId: string,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: LegalUpload | undefined,
  ) {
    if (!file) {
      throw new BadRequestException('Select a PDF document to upload');
    }
    return this.legalService.uploadDocument(recordId, user.id, file);
  }

  @Get('records/:recordId/documents/:documentId/download')
  @RequirePermissions('legal.read')
  async downloadDocument(
    @Param('recordId', new ParseUUIDPipe()) recordId: string,
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.legalService.documentFile(recordId, documentId);
    const encodedName = encodeURIComponent(file.originalName).replace(
      /['()*]/g,
      (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
    );
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodedName}`,
    );
    response.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(createReadStream(file.path));
  }
}
