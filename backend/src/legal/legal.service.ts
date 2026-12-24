import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { LegalDeadlineStatus, NotificationType, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CODE_PREFIXES,
  createWithSequentialCode,
  nextSequentialCode,
} from '../common/sequential-code';
import {
  CreateLegalDeadlineDto,
  CreateLegalRecordDto,
  UpdateLegalDeadlineDto,
  UpdateLegalRecordDto,
} from './dto/legal.dto';

const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024;
const recordsInclude = {
  createdBy: { select: { id: true, email: true } },
  documents: {
    select: {
      id: true,
      originalName: true,
      mimeType: true,
      sizeBytes: true,
      createdAt: true,
      uploadedBy: { select: { id: true, email: true } },
    },
    orderBy: { createdAt: 'desc' },
  },
  deadlines: { orderBy: { dueDate: 'asc' } },
} satisfies Prisma.LegalRecordInclude;

const deadlinesInclude = {
  record: { select: { id: true, reference: true, title: true } },
  createdBy: { select: { id: true, email: true } },
} satisfies Prisma.LegalDeadlineInclude;

export type LegalUpload = {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
};

@Injectable()
export class LegalService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LegalService.name);
  private readonly documentsDirectory = join(
    process.cwd(),
    'storage',
    'legal-documents',
  );
  private alertTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    this.scheduleNextAlertScan();
  }

  onModuleDestroy(): void {
    if (this.alertTimer) {
      clearTimeout(this.alertTimer);
    }
  }

  listRecords() {
    return this.prisma.legalRecord.findMany({
      include: recordsInclude,
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async createRecord(dto: CreateLegalRecordDto, actorId: string) {
    const startDate = dto.startDate ? this.parseDate(dto.startDate) : null;
    const endDate = dto.endDate ? this.parseDate(dto.endDate) : null;
    this.assertDateRange(startDate, endDate);
    const { prefix, width } = CODE_PREFIXES.legalRecord;
    try {
      return await createWithSequentialCode({
        nextCode: async () =>
          nextSequentialCode(
            prefix,
            (
              await this.prisma.legalRecord.findMany({
                where: { reference: { startsWith: `${prefix}-` } },
                select: { reference: true },
              })
            ).map((record) => record.reference),
            width,
          ),
        create: (reference) =>
          this.prisma.legalRecord.create({
            data: {
              type: dto.type,
              reference,
              title: this.requiredText(dto.title, 'Title'),
              counterparty: this.optionalText(dto.counterparty),
              description: this.optionalText(dto.description),
              startDate,
              endDate,
              createdById: actorId,
            },
            include: recordsInclude,
          }),
      });
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException(
          'A legal record with this reference already exists',
        );
      }
      throw error;
    }
  }

  async updateRecord(id: string, dto: UpdateLegalRecordDto) {
    const existing = await this.prisma.legalRecord.findUnique({
      where: { id },
      select: { startDate: true, endDate: true },
    });
    if (!existing) {
      throw new NotFoundException('Legal record not found');
    }
    const startDate =
      dto.startDate === undefined
        ? existing.startDate
        : dto.startDate
          ? this.parseDate(dto.startDate)
          : null;
    const endDate =
      dto.endDate === undefined
        ? existing.endDate
        : dto.endDate
          ? this.parseDate(dto.endDate)
          : null;
    this.assertDateRange(startDate, endDate);

    try {
      return await this.prisma.legalRecord.update({
        where: { id },
        data: {
          ...(dto.title !== undefined
            ? { title: this.requiredText(dto.title, 'Title') }
            : {}),
          ...(dto.counterparty !== undefined
            ? { counterparty: this.optionalText(dto.counterparty) }
            : {}),
          ...(dto.description !== undefined
            ? { description: this.optionalText(dto.description) }
            : {}),
          ...(dto.startDate !== undefined ? { startDate } : {}),
          ...(dto.endDate !== undefined ? { endDate } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
        },
        include: recordsInclude,
      });
    } catch (error) {
      this.throwForNotFound(error);
      throw error;
    }
  }

  async uploadDocument(recordId: string, actorId: string, file: LegalUpload) {
    await this.requireRecord(recordId);
    if (
      file.mimetype !== 'application/pdf' ||
      extname(file.originalname).toLowerCase() !== '.pdf' ||
      file.size < 1 ||
      file.size > MAX_DOCUMENT_SIZE ||
      file.size !== file.buffer.length ||
      file.buffer.subarray(0, 5).toString('ascii') !== '%PDF-'
    ) {
      throw new BadRequestException(
        'Only valid PDF files up to 10 MB are accepted',
      );
    }

    const storageKey = `${randomUUID()}.pdf`;
    const filePath = join(this.documentsDirectory, storageKey);
    await mkdir(this.documentsDirectory, { recursive: true });
    await writeFile(filePath, file.buffer, { flag: 'wx', mode: 0o600 });
    try {
      return await this.prisma.legalDocument.create({
        data: {
          recordId,
          uploadedById: actorId,
          originalName: this.safeOriginalName(file.originalname),
          storageKey,
          mimeType: 'application/pdf',
          sizeBytes: file.size,
        },
        select: {
          id: true,
          originalName: true,
          mimeType: true,
          sizeBytes: true,
          createdAt: true,
        },
      });
    } catch (error) {
      try {
        await unlink(filePath);
      } catch (cleanupError) {
        if (!this.hasErrorCode(cleanupError, 'ENOENT')) {
          throw new InternalServerErrorException(
            'The document upload failed and its temporary file could not be removed',
          );
        }
      }
      throw error;
    }
  }

  async documentFile(recordId: string, documentId: string) {
    const document = await this.prisma.legalDocument.findFirst({
      where: { id: documentId, recordId },
    });
    if (!document) {
      throw new NotFoundException('Legal document not found');
    }
    if (!/^[\w-]+\.pdf$/.test(document.storageKey)) {
      throw new InternalServerErrorException(
        'Invalid legal document storage key',
      );
    }
    const path = join(this.documentsDirectory, document.storageKey);
    try {
      await stat(path);
    } catch (error) {
      if (this.hasErrorCode(error, 'ENOENT')) {
        throw new NotFoundException('Legal document file not found');
      }
      throw error;
    }
    return { path, originalName: document.originalName };
  }

  async listDeadlines() {
    await this.notifyUpcomingDeadlines();
    return this.prisma.legalDeadline.findMany({
      include: deadlinesInclude,
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
    });
  }

  async createDeadline(dto: CreateLegalDeadlineDto, actorId: string) {
    if (dto.recordId) {
      await this.requireRecord(dto.recordId);
    }
    return this.prisma.legalDeadline.create({
      data: {
        ...(dto.recordId ? { recordId: dto.recordId } : {}),
        title: this.requiredText(dto.title, 'Title'),
        description: this.optionalText(dto.description),
        dueDate: this.parseDate(dto.dueDate),
        createdById: actorId,
      },
      include: deadlinesInclude,
    });
  }

  async updateDeadline(id: string, dto: UpdateLegalDeadlineDto) {
    try {
      return await this.prisma.legalDeadline.update({
        where: { id },
        data: {
          ...(dto.title !== undefined
            ? { title: this.requiredText(dto.title, 'Title') }
            : {}),
          ...(dto.description !== undefined
            ? { description: this.optionalText(dto.description) }
            : {}),
          ...(dto.dueDate !== undefined
            ? {
                dueDate: this.parseDate(dto.dueDate),
                alertSentAt: null,
              }
            : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
        },
        include: deadlinesInclude,
      });
    } catch (error) {
      this.throwForNotFound(error);
      throw error;
    }
  }

  async notifyUpcomingDeadlines(now = new Date()): Promise<void> {
    const alertThrough = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    await this.prisma.$transaction(async (transaction) => {
      const deadlines = await transaction.legalDeadline.findMany({
        where: {
          status: LegalDeadlineStatus.OPEN,
          alertSentAt: null,
          dueDate: { lte: alertThrough },
        },
        include: {
          record: { select: { reference: true, title: true } },
        },
      });

      for (const deadline of deadlines) {
        const claimed = await transaction.legalDeadline.updateMany({
          where: {
            id: deadline.id,
            status: LegalDeadlineStatus.OPEN,
            alertSentAt: null,
          },
          data: { alertSentAt: now },
        });
        if (claimed.count !== 1) {
          continue;
        }

        const notified = await this.notifications.notifyRole(
          transaction,
          'HR_MANAGER',
          {
            type: NotificationType.LEGAL_DEADLINE_DUE,
            title: 'Échéance juridique à surveiller',
            message: `${deadline.title} — échéance le ${this.formatDate(
              deadline.dueDate,
            )}${deadline.record ? ` (${deadline.record.reference})` : ''}.`,
            entityId: deadline.id,
          },
        );
        if (notified === 0) {
          await transaction.legalDeadline.update({
            where: { id: deadline.id },
            data: { alertSentAt: null },
          });
        }
      }
    });
  }

  private scheduleNextAlertScan(): void {
    const now = new Date();
    const nextScan = new Date(now);
    nextScan.setHours(8, 0, 0, 0);
    if (nextScan <= now) {
      nextScan.setDate(nextScan.getDate() + 1);
    }

    this.alertTimer = setTimeout(() => {
      void this.notifyUpcomingDeadlines()
        .then(() => this.scheduleNextAlertScan())
        .catch((error: unknown) => {
          this.logger.error(
            'Scheduled legal deadline alerts failed',
            error instanceof Error ? error.stack : String(error),
          );
          this.scheduleNextAlertScan();
        });
    }, nextScan.getTime() - now.getTime());
    this.alertTimer.unref();
  }

  private async requireRecord(id: string) {
    const record = await this.prisma.legalRecord.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!record) {
      throw new NotFoundException('Legal record not found');
    }
    return record;
  }

  private parseDate(value: string): Date {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Invalid date');
    }
    return date;
  }

  private assertDateRange(startDate: Date | null, endDate: Date | null): void {
    if (startDate && endDate && endDate < startDate) {
      throw new BadRequestException(
        'The end date must not precede the start date',
      );
    }
  }

  private formatDate(value: Date): string {
    return new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'medium',
      timeZone: 'UTC',
    }).format(value);
  }

  private requiredText(value: string, field: string): string {
    const text = value.trim();
    if (!text) {
      throw new BadRequestException(`${field} must not be empty`);
    }
    return text;
  }

  private optionalText(value?: string | null): string | null {
    return value?.trim() || null;
  }

  private safeOriginalName(value: string): string {
    const basename = value.replace(/[\\/]/g, '_').replace(/[\r\n"]/g, '');
    return basename.trim().slice(0, 180) || 'document.pdf';
  }

  private isUniqueViolation(error: unknown): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    );
  }

  private throwForNotFound(error: unknown): void {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2025'
    ) {
      throw new NotFoundException('Legal record not found');
    }
  }

  private hasErrorCode(error: unknown, code: string): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === code
    );
  }
}
