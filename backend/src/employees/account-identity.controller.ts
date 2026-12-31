import {
  Controller,
  Get,
  NotFoundException,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { createReadStream, existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { AccessTokenGuard } from '../auth/access-token.guard';
import { AllowPasswordChangePending } from '../auth/allow-password-change.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';

const STORAGE = join(process.cwd(), 'storage');

/**
 * Identité de l'utilisateur connecté pour l'en-tête de l'application : son nom, sa photo,
 * son entreprise et le logo de celle-ci. Aucune permission requise : chacun ne lit que les siens.
 */
@Controller('account')
@UseGuards(AccessTokenGuard)
@AllowPasswordChangePending()
export class AccountIdentityController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('identity')
  async identity(@CurrentUser() user: AuthenticatedUser) {
    const employee = await this.employee(user.id);
    if (!employee) {
      // Compte sans fiche (super administrateur) : le nom qu'il s'est donné dans son profil.
      const account = await this.prisma.user.findUnique({
        where: { id: user.id },
        select: { firstName: true, lastName: true },
      });
      return {
        employee: null,
        company: null,
        account: {
          firstName: account?.firstName ?? null,
          lastName: account?.lastName ?? null,
        },
      };
    }
    return {
      employee: {
        firstName: employee.firstName,
        lastName: employee.lastName,
        hasPhoto: !!employee.photoStorageKey,
        photoUpdatedAt: employee.photoUpdatedAt,
      },
      company: employee.company
        ? {
            id: employee.company.id,
            name: employee.company.name,
            hasLogo: !!employee.company.logoStorageKey,
          }
        : null,
    };
  }

  @Get('photo')
  async photo(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const employee = await this.employee(user.id);
    return this.send(
      response,
      'employee-photos',
      employee?.photoStorageKey,
      employee?.photoMimeType,
    );
  }

  @Get('company-logo')
  async companyLogo(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const company = (await this.employee(user.id))?.company;
    return this.send(
      response,
      'company-logos',
      company?.logoStorageKey,
      company?.logoMimeType,
    );
  }

  private employee(userId: string) {
    return this.prisma.employee.findUnique({
      where: { userId },
      select: {
        firstName: true,
        lastName: true,
        photoStorageKey: true,
        photoMimeType: true,
        photoUpdatedAt: true,
        company: {
          select: {
            id: true,
            name: true,
            logoStorageKey: true,
            logoMimeType: true,
          },
        },
      },
    });
  }

  private send(
    response: Response,
    folder: string,
    storageKey: string | null | undefined,
    mimeType: string | null | undefined,
  ): StreamableFile {
    const path = storageKey
      ? join(STORAGE, folder, basename(storageKey))
      : null;
    if (!path || !mimeType || !existsSync(path)) {
      throw new NotFoundException('Image introuvable.');
    }
    response.setHeader('Content-Type', mimeType);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-cache');
    return new StreamableFile(createReadStream(path));
  }
}
