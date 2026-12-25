import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { createReadStream } from 'node:fs';
import { AccessTokenGuard } from '../auth/access-token.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { EmployeesService } from './employees.service';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/require-permissions.decorator';
import {
  EmployeePhotoService,
  MAX_PHOTO_SIZE,
  PHOTO_ERROR,
  PHOTO_FORMATS,
  type PhotoUpload,
} from './employee-photo.service';

@Controller('employees/:id/photo')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class EmployeePhotoController {
  constructor(
    private readonly photos: EmployeePhotoService,
    private readonly employees: EmployeesService,
  ) {}

  @Post()
  @RequirePermissions('employee.manage')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_PHOTO_SIZE, files: 1 },
      fileFilter: (_request, file, callback) => {
        if (!PHOTO_FORMATS.has(file.mimetype)) {
          callback(new BadRequestException(PHOTO_ERROR), false);
          return;
        }
        callback(null, true);
      },
    }),
  )
  async upload(
    @Param('id', new ParseUUIDPipe()) id: string,
    @UploadedFile() file: PhotoUpload | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    if (!file) throw new BadRequestException('Choisissez une photo.');
    await this.employees.assertReach(user, 'employee.manage', id);
    return this.photos.set(id, file);
  }

  @Delete()
  @RequirePermissions('employee.manage')
  async remove(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.employees.assertReach(user, 'employee.manage', id);
    return this.photos.remove(id);
  }

  @Get()
  @RequirePermissions('employee.read')
  async photo(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const photo = await this.photos.file(id);
    response.setHeader('Content-Type', photo.mimeType);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, max-age=300');
    return new StreamableFile(createReadStream(photo.path));
  }
}
