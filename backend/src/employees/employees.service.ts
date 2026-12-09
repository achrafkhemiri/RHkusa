import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { EmployeeHistoryType, EmployeeStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateEmployeeDto,
  CreateEmploymentContractDto,
  UpdateEmployeeDto,
  UpdateEmploymentContractDto,
} from './dto/employee.dto';

const employeeListInclude = {
  position: {
    select: {
      id: true,
      code: true,
      title: true,
      department: { select: { id: true, name: true } },
    },
  },
  user: { select: { id: true, email: true } },
} satisfies Prisma.EmployeeInclude;

const employeeDetailsInclude = {
  ...employeeListInclude,
  contracts: { orderBy: { startDate: 'desc' } },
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
  history: {
    include: { actor: { select: { id: true, email: true } } },
    orderBy: { createdAt: 'desc' },
  },
} satisfies Prisma.EmployeeInclude;

const supportedDocuments = new Map([
  [
    'application/pdf',
    { storageExtension: '.pdf', allowedExtensions: ['.pdf'] },
  ],
  [
    'image/jpeg',
    { storageExtension: '.jpg', allowedExtensions: ['.jpg', '.jpeg'] },
  ],
  ['image/png', { storageExtension: '.png', allowedExtensions: ['.png'] }],
  [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    { storageExtension: '.docx', allowedExtensions: ['.docx'] },
  ],
]);
const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024;

export interface EmployeeUpload {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

@Injectable()
export class EmployeesService {
  private readonly documentsDirectory = join(
    process.cwd(),
    'storage',
    'employee-documents',
  );

  constructor(private readonly prisma: PrismaService) {}

  listEmployees() {
    return this.prisma.employee.findMany({
      include: employeeListInclude,
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
  }

  async ownProfile(userId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException(
        'No employee profile is linked to your account',
      );
    }
    return this.getProfile(employee.id, userId, false);
  }

  async getProfile(employeeId: string, userId: string, canManage: boolean) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      include: employeeDetailsInclude,
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    if (!canManage && employee.userId !== userId) {
      throw new ForbiddenException(
        'You can only view your own employee profile',
      );
    }
    return employee;
  }

  async createEmployee(dto: CreateEmployeeDto, actorId: string) {
    await this.validateReferences(dto.userId, dto.positionId);
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const employee = await transaction.employee.create({
          data: {
            employeeNumber: dto.employeeNumber.trim(),
            firstName: this.requiredText(dto.firstName, 'firstName'),
            lastName: this.requiredText(dto.lastName, 'lastName'),
            email: this.optionalText(dto.email),
            phone: this.optionalText(dto.phone),
            address: this.optionalText(dto.address),
            ...(dto.hiredAt !== undefined
              ? { hiredAt: this.optionalDate(dto.hiredAt) }
              : {}),
            ...(dto.userId !== undefined ? { userId: dto.userId } : {}),
            ...(dto.positionId !== undefined
              ? { positionId: dto.positionId }
              : {}),
          },
        });
        await transaction.employeeHistory.create({
          data: {
            employeeId: employee.id,
            actorId,
            type: EmployeeHistoryType.PROFILE_CREATED,
            description: 'Création de la fiche employé',
          },
        });
        return transaction.employee.findUniqueOrThrow({
          where: { id: employee.id },
          include: employeeDetailsInclude,
        });
      });
    } catch (error) {
      this.throwForUniqueConflict(error);
      throw error;
    }
  }

  async updateEmployee(
    employeeId: string,
    dto: UpdateEmployeeDto,
    actorId: string,
  ) {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const existing = await transaction.employee.findUnique({
          where: { id: employeeId },
        });
        if (!existing) {
          throw new NotFoundException('Employee not found');
        }

        await this.validateReferences(dto.userId, dto.positionId, employeeId);
        const positionChanged =
          dto.positionId !== undefined &&
          dto.positionId !== existing.positionId;
        const statusChanged =
          dto.status !== undefined && dto.status !== existing.status;
        const profileChanged = [
          dto.employeeNumber,
          dto.firstName,
          dto.lastName,
          dto.email,
          dto.phone,
          dto.address,
          dto.hiredAt,
          dto.userId,
        ].some((value) => value !== undefined);

        const updated = await transaction.employee.update({
          where: { id: employeeId },
          data: {
            ...(dto.employeeNumber !== undefined
              ? { employeeNumber: dto.employeeNumber.trim() }
              : {}),
            ...(dto.firstName !== undefined
              ? { firstName: this.requiredText(dto.firstName, 'firstName') }
              : {}),
            ...(dto.lastName !== undefined
              ? { lastName: this.requiredText(dto.lastName, 'lastName') }
              : {}),
            ...(dto.email !== undefined
              ? { email: this.optionalText(dto.email) }
              : {}),
            ...(dto.phone !== undefined
              ? { phone: this.optionalText(dto.phone) }
              : {}),
            ...(dto.address !== undefined
              ? { address: this.optionalText(dto.address) }
              : {}),
            ...(dto.hiredAt !== undefined
              ? { hiredAt: this.optionalDate(dto.hiredAt) }
              : {}),
            ...(dto.userId !== undefined ? { userId: dto.userId } : {}),
            ...(dto.positionId !== undefined
              ? { positionId: dto.positionId }
              : {}),
            ...(dto.status !== undefined ? { status: dto.status } : {}),
          },
        });

        if (profileChanged) {
          await transaction.employeeHistory.create({
            data: {
              employeeId,
              actorId,
              type: EmployeeHistoryType.PROFILE_UPDATED,
              description: 'Mise à jour du profil employé',
            },
          });
        }
        if (positionChanged) {
          const positionIds = [existing.positionId, dto.positionId].filter(
            (id): id is string => Boolean(id),
          );
          const changedPositions = await transaction.position.findMany({
            where: { id: { in: positionIds } },
            select: { id: true, title: true },
          });
          const previousTitle =
            changedPositions.find(
              (position) => position.id === existing.positionId,
            )?.title ?? 'Aucun poste';
          const nextTitle =
            changedPositions.find((position) => position.id === dto.positionId)
              ?.title ?? 'Aucun poste';
          await transaction.employeeHistory.create({
            data: {
              employeeId,
              actorId,
              type: EmployeeHistoryType.POSITION_CHANGED,
              description: `Changement de poste : ${previousTitle} → ${nextTitle}`,
            },
          });
        }
        if (statusChanged) {
          await transaction.employeeHistory.create({
            data: {
              employeeId,
              actorId,
              type: EmployeeHistoryType.STATUS_CHANGED,
              description:
                dto.status === EmployeeStatus.ACTIVE
                  ? 'Réactivation de la fiche employé'
                  : 'Désactivation de la fiche employé',
            },
          });
        }
        return transaction.employee.findUniqueOrThrow({
          where: { id: updated.id },
          include: employeeDetailsInclude,
        });
      });
    } catch (error) {
      this.throwForUniqueConflict(error);
      throw error;
    }
  }

  async deleteEmployee(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    const [
      contracts,
      documents,
      requests,
      balances,
      salarySettings,
      payrollEntries,
    ] = await Promise.all([
      this.prisma.employmentContract.count({ where: { employeeId } }),
      this.prisma.employeeDocument.count({ where: { employeeId } }),
      this.prisma.leaveRequest.count({ where: { employeeId } }),
      this.prisma.leaveBalance.count({ where: { employeeId } }),
      this.prisma.salarySetting.count({ where: { employeeId } }),
      this.prisma.payrollEntry.count({ where: { employeeId } }),
    ]);
    if (
      contracts +
        documents +
        requests +
        balances +
        salarySettings +
        payrollEntries >
      0
    ) {
      throw new ConflictException(
        'This employee has linked records, including payroll history; deactivate the profile instead of deleting it',
      );
    }
    await this.prisma.$transaction(async (transaction) => {
      await transaction.employeeHistory.deleteMany({ where: { employeeId } });
      await transaction.employee.delete({ where: { id: employeeId } });
    });
    return { id: employeeId, deleted: true };
  }

  async listContracts(employeeId: string, userId: string, canManage: boolean) {
    await this.requireAccess(employeeId, userId, canManage);
    return this.prisma.employmentContract.findMany({
      where: { employeeId },
      orderBy: { startDate: 'desc' },
    });
  }

  async createContract(
    employeeId: string,
    dto: CreateEmploymentContractDto,
    actorId: string,
  ) {
    await this.requireEmployee(employeeId);
    const dates = this.contractDates(dto);
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const contract = await transaction.employmentContract.create({
          data: {
            employeeId,
            reference: dto.reference.trim(),
            contractType: dto.contractType,
            ...dates,
            ...(dto.weeklyHours !== undefined
              ? { weeklyHours: dto.weeklyHours }
              : {}),
            ...(dto.status !== undefined ? { status: dto.status } : {}),
            notes: this.optionalText(dto.notes),
          },
        });
        await transaction.employeeHistory.create({
          data: {
            employeeId,
            actorId,
            type: EmployeeHistoryType.CONTRACT_CREATED,
            description: `Création du contrat ${contract.reference}`,
          },
        });
        return contract;
      });
    } catch (error) {
      this.throwForUniqueConflict(error);
      throw error;
    }
  }

  async updateContract(
    employeeId: string,
    contractId: string,
    dto: UpdateEmploymentContractDto,
    actorId: string,
  ) {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const existing = await transaction.employmentContract.findFirst({
          where: { id: contractId, employeeId },
        });
        if (!existing) {
          throw new NotFoundException('Employment contract not found');
        }
        const values = {
          startDate: dto.startDate
            ? this.parseDate(dto.startDate)
            : existing.startDate,
          endDate:
            dto.endDate !== undefined
              ? this.optionalDate(dto.endDate)
              : existing.endDate,
          trialPeriodEnd:
            dto.trialPeriodEnd !== undefined
              ? this.optionalDate(dto.trialPeriodEnd)
              : existing.trialPeriodEnd,
        };
        this.validateContractDates(
          values.startDate,
          values.endDate,
          values.trialPeriodEnd,
        );
        const contract = await transaction.employmentContract.update({
          where: { id: contractId },
          data: {
            ...(dto.reference !== undefined
              ? { reference: dto.reference.trim() }
              : {}),
            ...(dto.contractType !== undefined
              ? { contractType: dto.contractType }
              : {}),
            ...(dto.startDate !== undefined
              ? { startDate: values.startDate }
              : {}),
            ...(dto.endDate !== undefined ? { endDate: values.endDate } : {}),
            ...(dto.trialPeriodEnd !== undefined
              ? { trialPeriodEnd: values.trialPeriodEnd }
              : {}),
            ...(dto.weeklyHours !== undefined
              ? { weeklyHours: dto.weeklyHours }
              : {}),
            ...(dto.status !== undefined ? { status: dto.status } : {}),
            ...(dto.notes !== undefined
              ? { notes: this.optionalText(dto.notes) }
              : {}),
          },
        });
        await transaction.employeeHistory.create({
          data: {
            employeeId,
            actorId,
            type: EmployeeHistoryType.CONTRACT_UPDATED,
            description: `Mise à jour du contrat ${contract.reference}`,
          },
        });
        return contract;
      });
    } catch (error) {
      this.throwForUniqueConflict(error);
      throw error;
    }
  }

  async deleteContract(
    employeeId: string,
    contractId: string,
    actorId: string,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const contract = await transaction.employmentContract.findFirst({
        where: { id: contractId, employeeId },
      });
      if (!contract) {
        throw new NotFoundException('Employment contract not found');
      }
      await transaction.employeeHistory.create({
        data: {
          employeeId,
          actorId,
          type: EmployeeHistoryType.CONTRACT_DELETED,
          description: `Suppression du contrat ${contract.reference}`,
        },
      });
      await transaction.employmentContract.delete({
        where: { id: contractId },
      });
      return { id: contractId, deleted: true };
    });
  }

  async listHistory(employeeId: string, userId: string, canManage: boolean) {
    await this.requireAccess(employeeId, userId, canManage);
    return this.prisma.employeeHistory.findMany({
      where: { employeeId },
      include: { actor: { select: { id: true, email: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listDocuments(employeeId: string, userId: string, canManage: boolean) {
    await this.requireAccess(employeeId, userId, canManage);
    return this.prisma.employeeDocument.findMany({
      where: { employeeId },
      select: {
        id: true,
        originalName: true,
        mimeType: true,
        sizeBytes: true,
        createdAt: true,
        uploadedBy: { select: { id: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async uploadDocument(
    employeeId: string,
    actorId: string,
    file: EmployeeUpload,
  ) {
    await this.requireEmployee(employeeId);
    const documentFormat = supportedDocuments.get(file.mimetype);
    if (
      !documentFormat ||
      !documentFormat.allowedExtensions.includes(
        extname(file.originalname).toLowerCase(),
      ) ||
      file.size > MAX_DOCUMENT_SIZE ||
      !this.validFileSignature(file)
    ) {
      throw new BadRequestException(
        'Only valid PDF, JPEG, PNG and DOCX documents are accepted',
      );
    }
    const storageKey = `${randomUUID()}${documentFormat.storageExtension}`;
    await mkdir(this.documentsDirectory, { recursive: true });
    const filePath = join(this.documentsDirectory, storageKey);
    await writeFile(filePath, file.buffer, { flag: 'wx', mode: 0o600 });

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const document = await transaction.employeeDocument.create({
          data: {
            employeeId,
            uploadedById: actorId,
            originalName: this.safeOriginalName(file.originalname),
            storageKey,
            mimeType: file.mimetype,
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
        await transaction.employeeHistory.create({
          data: {
            employeeId,
            actorId,
            type: EmployeeHistoryType.DOCUMENT_UPLOADED,
            description: `Ajout du document ${document.originalName}`,
          },
        });
        return document;
      });
    } catch (error) {
      try {
        await unlink(filePath);
      } catch (cleanupError) {
        if (!hasErrorCode(cleanupError, 'ENOENT')) {
          throw new InternalServerErrorException(
            'The document upload failed and its temporary file could not be removed',
          );
        }
      }
      throw error;
    }
  }

  async documentFile(
    employeeId: string,
    documentId: string,
    userId: string,
    canManage: boolean,
  ) {
    await this.requireAccess(employeeId, userId, canManage);
    const document = await this.prisma.employeeDocument.findFirst({
      where: { id: documentId, employeeId },
    });
    if (!document) {
      throw new NotFoundException('Employee document not found');
    }
    if (!/^[\w-]+\.(pdf|jpg|png|docx)$/.test(document.storageKey)) {
      throw new InternalServerErrorException(
        'Invalid employee document storage key',
      );
    }
    const path = join(this.documentsDirectory, document.storageKey);
    try {
      await stat(path);
    } catch (error) {
      if (hasErrorCode(error, 'ENOENT')) {
        throw new NotFoundException('Employee document file not found');
      }
      throw error;
    }
    return {
      path,
      originalName: document.originalName,
      mimeType: document.mimeType,
    };
  }

  async deleteDocument(
    employeeId: string,
    documentId: string,
    actorId: string,
  ) {
    const document = await this.prisma.employeeDocument.findFirst({
      where: { id: documentId, employeeId },
    });
    if (!document) {
      throw new NotFoundException('Employee document not found');
    }
    const filePath = join(this.documentsDirectory, document.storageKey);
    try {
      await unlink(filePath);
    } catch (error) {
      if (!hasErrorCode(error, 'ENOENT')) {
        throw new InternalServerErrorException(
          'The employee document could not be removed from storage',
        );
      }
    }
    await this.prisma.$transaction(async (transaction) => {
      await transaction.employeeHistory.create({
        data: {
          employeeId,
          actorId,
          type: EmployeeHistoryType.DOCUMENT_DELETED,
          description: `Suppression du document ${document.originalName}`,
        },
      });
      await transaction.employeeDocument.delete({ where: { id: documentId } });
    });
    return { id: documentId, deleted: true };
  }

  private async requireAccess(
    employeeId: string,
    userId: string,
    canManage: boolean,
  ) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, userId: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    if (!canManage && employee.userId !== userId) {
      throw new ForbiddenException(
        'You can only access your own employee records',
      );
    }
    return employee;
  }

  private async requireEmployee(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    return employee;
  }

  private async validateReferences(
    userId?: string | null,
    positionId?: string | null,
    employeeId?: string,
  ) {
    if (positionId) {
      const position = await this.prisma.position.findUnique({
        where: { id: positionId },
        select: { id: true },
      });
      if (!position) {
        throw new NotFoundException('Position not found');
      }
    }
    if (userId) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          status: true,
          employee: { select: { id: true } },
        },
      });
      if (!user) {
        throw new NotFoundException('User not found');
      }
      if (user.status !== 'ACTIVE') {
        throw new BadRequestException(
          'Only active user accounts can be linked',
        );
      }
      if (user.employee && user.employee.id !== employeeId) {
        throw new ConflictException(
          'This user already has an employee profile',
        );
      }
    }
  }

  private contractDates(
    dto: CreateEmploymentContractDto,
  ): Pick<
    Prisma.EmploymentContractCreateInput,
    'startDate' | 'endDate' | 'trialPeriodEnd'
  > {
    const startDate = this.parseDate(dto.startDate);
    const endDate = this.optionalDate(dto.endDate);
    const trialPeriodEnd = this.optionalDate(dto.trialPeriodEnd);
    this.validateContractDates(startDate, endDate, trialPeriodEnd);
    return { startDate, endDate, trialPeriodEnd };
  }

  private validateContractDates(
    startDate: Date,
    endDate: Date | null,
    trialPeriodEnd: Date | null,
  ) {
    if (endDate && endDate < startDate) {
      throw new BadRequestException(
        'The contract end date must be on or after its start date',
      );
    }
    if (trialPeriodEnd && trialPeriodEnd < startDate) {
      throw new BadRequestException(
        'The trial period must end on or after the contract start date',
      );
    }
    if (endDate && trialPeriodEnd && trialPeriodEnd > endDate) {
      throw new BadRequestException(
        'The trial period cannot end after the contract',
      );
    }
  }

  private parseDate(value: string): Date {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (
      Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value
    ) {
      throw new BadRequestException('Invalid date');
    }
    return date;
  }

  private optionalDate(value?: string | null): Date | null {
    return value ? this.parseDate(value) : null;
  }

  private optionalText(value?: string | null): string | null {
    return value?.trim() || null;
  }

  private requiredText(value: string, field: string): string {
    const text = value.trim();
    if (!text) {
      throw new BadRequestException(`${field} must not be empty`);
    }
    return text;
  }

  private safeOriginalName(value: string): string {
    const basename = value.replace(/[\\/]/g, '_').replace(/[\r\n"]/g, '');
    const trimmed = basename.trim().slice(0, 180);
    return trimmed || 'document';
  }

  private validFileSignature(file: EmployeeUpload): boolean {
    if (!file.buffer?.length || file.size !== file.buffer.length) {
      return false;
    }
    if (file.mimetype === 'application/pdf') {
      return file.buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    }
    if (file.mimetype === 'image/png') {
      return file.buffer
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    }
    if (file.mimetype === 'image/jpeg') {
      return (
        file.buffer[0] === 0xff &&
        file.buffer[1] === 0xd8 &&
        file.buffer[2] === 0xff
      );
    }
    return (
      file.mimetype ===
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document' &&
      file.buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))
    );
  }

  private throwForUniqueConflict(error: unknown): void {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new ConflictException(
        'An employee number, account link or contract reference is already in use',
      );
    }
  }
}

function hasErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === code
  );
}
