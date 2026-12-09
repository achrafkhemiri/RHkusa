import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EmployeeStatus,
  LeaveRequestStatus,
  NotificationType,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateLeaveRequestDto,
  CreateLeaveTypeDto,
  LeaveDecision,
  ReviewLeaveRequestDto,
  SetLeaveBalanceDto,
  UpdateLeaveTypeDto,
} from './dto/leave.dto';
import { NotificationsService } from '../notifications/notifications.service';

const requestInclude = {
  employee: {
    select: {
      id: true,
      employeeNumber: true,
      firstName: true,
      lastName: true,
      userId: true,
    },
  },
  leaveType: true,
  reviewer: { select: { id: true, email: true } },
} satisfies Prisma.LeaveRequestInclude;

const DAY_MS = 24 * 60 * 60 * 1000;

interface DayBucket {
  year: number;
  days: number;
}

@Injectable()
export class LeavesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  listTypes(includeInactive: boolean) {
    return this.prisma.leaveType.findMany({
      where: includeInactive ? undefined : { isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  async createType(dto: CreateLeaveTypeDto) {
    try {
      return await this.prisma.leaveType.create({
        data: {
          ...dto,
          description: dto.description?.trim() || null,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A leave type with this code already exists',
        );
      }
      throw error;
    }
  }

  async updateType(id: string, dto: UpdateLeaveTypeDto) {
    try {
      return await this.prisma.leaveType.update({
        where: { id },
        data: {
          ...dto,
          ...(dto.description !== undefined
            ? { description: dto.description.trim() || null }
            : {}),
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException('Leave type not found');
      }
      throw error;
    }
  }

  async deleteType(id: string) {
    const leaveType = await this.prisma.leaveType.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!leaveType) {
      throw new NotFoundException('Leave type not found');
    }
    const [requests, balances] = await Promise.all([
      this.prisma.leaveRequest.count({ where: { leaveTypeId: id } }),
      this.prisma.leaveBalance.count({ where: { leaveTypeId: id } }),
    ]);
    if (requests + balances > 0) {
      throw new ConflictException(
        'A leave type with requests or balances cannot be deleted; deactivate it instead',
      );
    }
    return this.prisma.leaveType.delete({ where: { id } });
  }

  listEmployees() {
    return this.prisma.employee.findMany({
      where: { status: EmployeeStatus.ACTIVE },
      select: {
        id: true,
        employeeNumber: true,
        firstName: true,
        lastName: true,
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
  }

  async myBalances(userId: string, year: number) {
    this.validateYear(year);
    const employee = await this.employeeForUser(userId);
    return this.prisma.leaveBalance.findMany({
      where: { employeeId: employee.id, year },
      include: { leaveType: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  listBalances(year: number) {
    this.validateYear(year);
    return this.prisma.leaveBalance.findMany({
      where: { year },
      include: {
        employee: {
          select: {
            id: true,
            employeeNumber: true,
            firstName: true,
            lastName: true,
          },
        },
        leaveType: true,
      },
      orderBy: [
        { employee: { lastName: 'asc' } },
        { leaveType: { name: 'asc' } },
      ],
    });
  }

  async setBalance(dto: SetLeaveBalanceDto) {
    this.validateYear(dto.year);
    await this.requireEmployee(dto.employeeId);
    const leaveType = await this.prisma.leaveType.findUnique({
      where: { id: dto.leaveTypeId },
    });
    if (!leaveType) {
      throw new NotFoundException('Leave type not found');
    }
    if (!leaveType.tracksBalance) {
      throw new BadRequestException('This leave type does not use a balance');
    }

    const where = {
      employeeId_leaveTypeId_year: {
        employeeId: dto.employeeId,
        leaveTypeId: dto.leaveTypeId,
        year: dto.year,
      },
    };
    const existing = await this.prisma.leaveBalance.findUnique({ where });
    if (!existing) {
      try {
        return await this.prisma.leaveBalance.create({
          data: {
            employeeId: dto.employeeId,
            leaveTypeId: dto.leaveTypeId,
            year: dto.year,
            entitledDays: dto.entitledDays,
          },
          include: { employee: true, leaveType: true },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          throw new ConflictException(
            'The leave balance was changed concurrently; reload and try again',
          );
        }
        throw error;
      }
    }

    const updated = await this.prisma.leaveBalance.updateMany({
      where: {
        id: existing.id,
        usedDays: { lte: dto.entitledDays },
      },
      data: { entitledDays: dto.entitledDays },
    });
    if (updated.count !== 1) {
      throw new BadRequestException(
        'The entitlement cannot be lower than the number of approved days already used',
      );
    }
    return this.prisma.leaveBalance.findUniqueOrThrow({
      where: { id: existing.id },
      include: { employee: true, leaveType: true },
    });
  }

  myRequests(userId: string) {
    return this.employeeForUser(userId).then((employee) =>
      this.prisma.leaveRequest.findMany({
        where: { employeeId: employee.id },
        include: requestInclude,
        orderBy: { createdAt: 'desc' },
      }),
    );
  }

  listRequests() {
    return this.prisma.leaveRequest.findMany({
      include: requestInclude,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });
  }

  async createRequest(userId: string, dto: CreateLeaveRequestDto) {
    const employee = await this.employeeForUser(userId);
    const leaveType = await this.prisma.leaveType.findUnique({
      where: { id: dto.leaveTypeId },
    });
    if (!leaveType || !leaveType.isActive) {
      throw new NotFoundException('Active leave type not found');
    }

    const startDate = this.parseDate(dto.startDate);
    const endDate = this.parseDate(dto.endDate);
    if (endDate < startDate) {
      throw new BadRequestException(
        'The end date must be on or after the start date',
      );
    }
    const requestedDays = this.countWeekdays(startDate, endDate);
    if (requestedDays < 1) {
      throw new BadRequestException(
        'The selected period contains no working days',
      );
    }

    const overlap = await this.prisma.leaveRequest.findFirst({
      where: {
        employeeId: employee.id,
        status: {
          in: [LeaveRequestStatus.PENDING, LeaveRequestStatus.APPROVED],
        },
        startDate: { lte: endDate },
        endDate: { gte: startDate },
      },
      select: { id: true },
    });
    if (overlap) {
      throw new ConflictException(
        'This request overlaps an existing pending or approved leave',
      );
    }

    if (leaveType.tracksBalance) {
      await this.assertAvailableBalance(
        employee.id,
        leaveType.id,
        this.dayBuckets(startDate, endDate),
      );
    }

    return this.prisma.$transaction(async (transaction) => {
      const request = await transaction.leaveRequest.create({
        data: {
          employeeId: employee.id,
          leaveTypeId: leaveType.id,
          startDate,
          endDate,
          requestedDays,
          reason: dto.reason.trim(),
        },
        include: requestInclude,
      });
      await this.notifications.notifyRole(transaction, 'HR_MANAGER', {
        type: NotificationType.LEAVE_REQUEST_SUBMITTED,
        title: 'Nouvelle demande de congé',
        message: `${request.employee.firstName} ${request.employee.lastName} a soumis une demande de ${request.leaveType.name}.`,
        entityId: request.id,
      });
      return request;
    });
  }

  async decideRequest(
    requestId: string,
    reviewerId: string,
    dto: ReviewLeaveRequestDto,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const request = await transaction.leaveRequest.findUnique({
        where: { id: requestId },
        include: {
          employee: { select: { id: true, userId: true } },
          leaveType: { select: { tracksBalance: true, name: true } },
        },
      });
      if (!request) {
        throw new NotFoundException('Leave request not found');
      }
      if (request.status !== LeaveRequestStatus.PENDING) {
        throw new ConflictException('Only pending requests can be reviewed');
      }
      if (request.employee.userId === reviewerId) {
        throw new ForbiddenException(
          'You cannot approve your own leave request',
        );
      }

      if (
        dto.decision === LeaveDecision.APPROVE &&
        request.leaveType.tracksBalance
      ) {
        await this.consumeBalance(
          transaction,
          request.employeeId,
          request.leaveTypeId,
          this.dayBuckets(request.startDate, request.endDate),
        );
      }

      const updated = await transaction.leaveRequest.updateMany({
        where: { id: requestId, status: LeaveRequestStatus.PENDING },
        data: {
          status:
            dto.decision === LeaveDecision.APPROVE
              ? LeaveRequestStatus.APPROVED
              : LeaveRequestStatus.REJECTED,
          reviewerId,
          reviewerNote: dto.reviewerNote?.trim() || null,
          reviewedAt: new Date(),
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'This request was already reviewed; reload and try again',
        );
      }

      const reviewedRequest = await transaction.leaveRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: requestInclude,
      });
      await this.notifications.notifyUser(
        transaction,
        request.employee.userId,
        {
          type: NotificationType.LEAVE_REQUEST_DECIDED,
          title:
            dto.decision === LeaveDecision.APPROVE
              ? 'Demande de congé approuvée'
              : 'Demande de congé refusée',
          message: `${request.leaveType.name} : votre demande a été ${
            dto.decision === LeaveDecision.APPROVE ? 'approuvée' : 'refusée'
          }.`,
          entityId: requestId,
        },
      );
      return reviewedRequest;
    });
  }

  async cancelRequest(requestId: string, userId: string) {
    return this.prisma.$transaction(async (transaction) => {
      const request = await transaction.leaveRequest.findUnique({
        where: { id: requestId },
        include: {
          employee: { select: { userId: true } },
          leaveType: { select: { tracksBalance: true } },
        },
      });
      if (!request) {
        throw new NotFoundException('Leave request not found');
      }
      if (request.employee.userId !== userId) {
        throw new ForbiddenException('You can only cancel your own requests');
      }
      if (
        request.status !== LeaveRequestStatus.PENDING &&
        request.status !== LeaveRequestStatus.APPROVED
      ) {
        throw new ConflictException(
          'Only pending or approved requests can be cancelled',
        );
      }

      if (
        request.status === LeaveRequestStatus.APPROVED &&
        request.leaveType.tracksBalance
      ) {
        await this.refundBalance(
          transaction,
          request.employeeId,
          request.leaveTypeId,
          this.dayBuckets(request.startDate, request.endDate),
        );
      }

      const updated = await transaction.leaveRequest.updateMany({
        where: { id: requestId, status: request.status },
        data: { status: LeaveRequestStatus.CANCELLED },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'This request changed while being cancelled; reload and try again',
        );
      }
      await this.notifications.notifyRole(transaction, 'HR_MANAGER', {
        type: NotificationType.LEAVE_REQUEST_CANCELLED,
        title: 'Demande de congé annulée',
        message: 'Un employé a annulé une demande de congé.',
        entityId: requestId,
      });
      return transaction.leaveRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: requestInclude,
      });
    });
  }

  async calendar(
    userId: string,
    canManage: boolean,
    year: number,
    month: number,
  ) {
    this.validateYear(year);
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      throw new BadRequestException('Month must be between 1 and 12');
    }
    const startDate = new Date(Date.UTC(year, month - 1, 1));
    const endDate = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
    const employee = canManage ? null : await this.employeeForUser(userId);
    return this.prisma.leaveRequest.findMany({
      where: {
        status: LeaveRequestStatus.APPROVED,
        startDate: { lte: endDate },
        endDate: { gte: startDate },
        ...(employee ? { employeeId: employee.id } : {}),
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeNumber: true,
            firstName: true,
            lastName: true,
          },
        },
        leaveType: {
          select: { id: true, code: true, name: true, isPaid: true },
        },
      },
      orderBy: [{ startDate: 'asc' }, { employee: { lastName: 'asc' } }],
    });
  }

  private async employeeForUser(userId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
    });
    if (!employee || employee.status !== EmployeeStatus.ACTIVE) {
      throw new ForbiddenException(
        'An active employee profile must be linked to your account',
      );
    }
    return employee;
  }

  private async requireEmployee(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, status: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    if (employee.status !== EmployeeStatus.ACTIVE) {
      throw new BadRequestException(
        'Balances can only be assigned to active employees',
      );
    }
    return employee;
  }

  private async assertAvailableBalance(
    employeeId: string,
    leaveTypeId: string,
    buckets: DayBucket[],
  ): Promise<void> {
    for (const bucket of buckets) {
      const balance = await this.prisma.leaveBalance.findUnique({
        where: {
          employeeId_leaveTypeId_year: {
            employeeId,
            leaveTypeId,
            year: bucket.year,
          },
        },
      });
      if (!balance || balance.entitledDays - balance.usedDays < bucket.days) {
        throw new BadRequestException(
          `Insufficient leave balance for ${bucket.year}`,
        );
      }
    }
  }

  private async consumeBalance(
    transaction: Prisma.TransactionClient,
    employeeId: string,
    leaveTypeId: string,
    buckets: DayBucket[],
  ): Promise<void> {
    for (const bucket of buckets) {
      const balance = await transaction.leaveBalance.findUnique({
        where: {
          employeeId_leaveTypeId_year: {
            employeeId,
            leaveTypeId,
            year: bucket.year,
          },
        },
      });
      if (!balance || balance.entitledDays - balance.usedDays < bucket.days) {
        throw new BadRequestException(
          `Insufficient leave balance for ${bucket.year}`,
        );
      }
      const updated = await transaction.leaveBalance.updateMany({
        where: {
          id: balance.id,
          usedDays: balance.usedDays,
          entitledDays: { gte: balance.usedDays + bucket.days },
        },
        data: { usedDays: { increment: bucket.days } },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'The leave balance changed concurrently; retry the approval',
        );
      }
    }
  }

  private async refundBalance(
    transaction: Prisma.TransactionClient,
    employeeId: string,
    leaveTypeId: string,
    buckets: DayBucket[],
  ): Promise<void> {
    for (const bucket of buckets) {
      const balance = await transaction.leaveBalance.findUnique({
        where: {
          employeeId_leaveTypeId_year: {
            employeeId,
            leaveTypeId,
            year: bucket.year,
          },
        },
      });
      if (!balance) {
        throw new ConflictException(
          `The leave balance for ${bucket.year} no longer exists`,
        );
      }
      const updated = await transaction.leaveBalance.updateMany({
        where: { id: balance.id, usedDays: { gte: bucket.days } },
        data: { usedDays: { decrement: bucket.days } },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          `The leave balance for ${bucket.year} cannot be refunded`,
        );
      }
    }
  }

  private parseDate(value: string): Date {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Invalid leave date');
    }
    return new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
    );
  }

  private countWeekdays(startDate: Date, endDate: Date): number {
    const totalDays =
      Math.floor((endDate.getTime() - startDate.getTime()) / DAY_MS) + 1;
    const fullWeeks = Math.floor(totalDays / 7);
    let weekdays = fullWeeks * 5;
    const remainder = totalDays % 7;
    const firstDay = startDate.getUTCDay();
    for (let offset = 0; offset < remainder; offset += 1) {
      const day = (firstDay + (fullWeeks * 7 + offset)) % 7;
      if (day !== 0 && day !== 6) {
        weekdays += 1;
      }
    }
    return weekdays;
  }

  private dayBuckets(startDate: Date, endDate: Date): DayBucket[] {
    const buckets: DayBucket[] = [];
    let segmentStart = startDate;
    while (segmentStart <= endDate) {
      const year = segmentStart.getUTCFullYear();
      const nextYear = new Date(Date.UTC(year + 1, 0, 1));
      const segmentEnd = new Date(
        Math.min(endDate.getTime(), nextYear.getTime() - DAY_MS),
      );
      const days = this.countWeekdays(segmentStart, segmentEnd);
      if (days > 0) {
        buckets.push({ year, days });
      }
      segmentStart = new Date(segmentEnd.getTime() + DAY_MS);
    }
    return buckets;
  }

  private validateYear(year: number): void {
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new BadRequestException('Year must be between 2000 and 2100');
    }
  }
}
