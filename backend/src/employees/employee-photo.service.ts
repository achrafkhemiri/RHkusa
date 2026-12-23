import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';

export const MAX_PHOTO_SIZE = 2 * 1024 * 1024;
export const PHOTO_FORMATS = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/webp', '.webp'],
]);
export const PHOTO_ERROR =
  'La photo doit être une image PNG, JPEG ou WebP de 2 Mo maximum.';

export type PhotoUpload = { buffer: Buffer; mimetype: string; size: number };

/** Le contenu correspond bien au type annoncé (PNG, JPEG ou WebP). */
function validSignature(file: PhotoUpload): boolean {
  const bytes = file.buffer;
  if (!bytes?.length || bytes.length !== file.size) return false;
  if (file.mimetype === 'image/png') {
    return bytes
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (file.mimetype === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return (
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

/** Photo de la fiche employé : envoi, lecture et suppression (comme le logo d'entreprise). */
@Injectable()
export class EmployeePhotoService {
  private readonly directory = join(
    process.cwd(),
    'storage',
    'employee-photos',
  );

  constructor(private readonly prisma: PrismaService) {}

  async set(employeeId: string, file: PhotoUpload) {
    const employee = await this.find(employeeId);
    const extension = PHOTO_FORMATS.get(file.mimetype);
    if (!extension || file.size > MAX_PHOTO_SIZE || !validSignature(file)) {
      throw new BadRequestException(PHOTO_ERROR);
    }
    const storageKey = `${randomUUID()}${extension}`;
    await mkdir(this.directory, { recursive: true });
    await writeFile(join(this.directory, storageKey), file.buffer, {
      flag: 'wx',
      mode: 0o600,
    });
    const updated = await this.prisma.employee.update({
      where: { id: employeeId },
      data: {
        photoStorageKey: storageKey,
        photoMimeType: file.mimetype,
        photoUpdatedAt: new Date(),
      },
      select: { id: true, photoUpdatedAt: true },
    });
    await this.removeFile(employee.photoStorageKey);
    return updated;
  }

  async remove(employeeId: string) {
    const employee = await this.find(employeeId);
    const updated = await this.prisma.employee.update({
      where: { id: employeeId },
      data: {
        photoStorageKey: null,
        photoMimeType: null,
        photoUpdatedAt: null,
      },
      select: { id: true, photoUpdatedAt: true },
    });
    await this.removeFile(employee.photoStorageKey);
    return updated;
  }

  async file(employeeId: string): Promise<{ path: string; mimeType: string }> {
    const employee = await this.find(employeeId);
    if (!employee.photoStorageKey || !employee.photoMimeType) {
      throw new NotFoundException('Cet employé n’a pas de photo.');
    }
    return {
      path: join(this.directory, basename(employee.photoStorageKey)),
      mimeType: employee.photoMimeType,
    };
  }

  private async find(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { photoStorageKey: true, photoMimeType: true },
    });
    if (!employee) throw new NotFoundException('Employé introuvable.');
    return employee;
  }

  private async removeFile(storageKey: string | null): Promise<void> {
    if (!storageKey) return;
    try {
      await unlink(join(this.directory, basename(storageKey)));
    } catch {
      // Fichier déjà absent : rien à faire.
    }
  }
}
