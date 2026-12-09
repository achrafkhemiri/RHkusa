import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EmployeeHistoryType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateBranchDto,
  CreateCompanyDto,
  CreateDepartmentDto,
  CreateEmployeeDto,
  CreatePositionDto,
  CreateTeamDto,
  UpdateBranchDto,
  UpdateCompanyDto,
  UpdateDepartmentDto,
  UpdatePositionDto,
  UpdateTeamDto,
} from './dto/organization.dto';

@Injectable()
export class OrganizationService {
  constructor(private readonly prisma: PrismaService) {}

  async orgChart() {
    const [companies, branches, departments, teams, positions, employees] =
      await Promise.all([
        this.prisma.company.findMany({ orderBy: { name: 'asc' } }),
        this.prisma.branch.findMany({
          include: { company: { select: { id: true, name: true } } },
          orderBy: { name: 'asc' },
        }),
        this.prisma.department.findMany({
          include: {
            company: { select: { id: true, name: true } },
            branch: { select: { id: true, name: true } },
          },
          orderBy: { name: 'asc' },
        }),
        this.prisma.team.findMany({
          include: { department: { select: { id: true, name: true } } },
          orderBy: { name: 'asc' },
        }),
        this.prisma.position.findMany({
          include: {
            department: { select: { id: true, name: true } },
            team: { select: { id: true, name: true } },
            parentPosition: { select: { id: true, title: true } },
            employees: {
              where: { status: 'ACTIVE' },
              select: { id: true, firstName: true, lastName: true },
            },
          },
          orderBy: { title: 'asc' },
        }),
        this.prisma.employee.findMany({
          select: {
            id: true,
            employeeNumber: true,
            firstName: true,
            lastName: true,
            status: true,
            hiredAt: true,
            userId: true,
            positionId: true,
            position: { select: { id: true, code: true, title: true } },
          },
          orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        }),
      ]);

    return { companies, branches, departments, teams, positions, employees };
  }

  async createCompany(dto: CreateCompanyDto) {
    return this.createUnique(() =>
      this.prisma.company.create({
        data: this.compact(dto),
      }),
    );
  }

  async createBranch(dto: CreateBranchDto) {
    await this.requireCompany(dto.companyId);
    return this.createUnique(() =>
      this.prisma.branch.create({
        data: this.compact(dto),
        include: { company: { select: { id: true, name: true } } },
      }),
    );
  }

  async createDepartment(dto: CreateDepartmentDto) {
    await this.requireCompany(dto.companyId);
    if (dto.branchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: dto.branchId },
        select: { companyId: true },
      });
      if (!branch) {
        throw new NotFoundException('Branch not found');
      }
      if (branch.companyId !== dto.companyId) {
        throw new BadRequestException(
          'The branch must belong to the selected company',
        );
      }
    }

    return this.createUnique(() =>
      this.prisma.department.create({
        data: this.compact(dto),
        include: {
          company: { select: { id: true, name: true } },
          branch: { select: { id: true, name: true } },
        },
      }),
    );
  }

  async createTeam(dto: CreateTeamDto) {
    await this.requireDepartment(dto.departmentId);
    return this.createUnique(() =>
      this.prisma.team.create({
        data: this.compact(dto),
        include: { department: { select: { id: true, name: true } } },
      }),
    );
  }

  async createPosition(dto: CreatePositionDto) {
    await this.requireDepartment(dto.departmentId);

    if (dto.teamId) {
      const team = await this.prisma.team.findUnique({
        where: { id: dto.teamId },
        select: { departmentId: true },
      });
      if (!team) {
        throw new NotFoundException('Team not found');
      }
      if (team.departmentId !== dto.departmentId) {
        throw new BadRequestException(
          'The team must belong to the selected department',
        );
      }
    }

    if (dto.parentPositionId) {
      const parent = await this.prisma.position.findUnique({
        where: { id: dto.parentPositionId },
        select: { departmentId: true },
      });
      if (!parent) {
        throw new NotFoundException('Parent position not found');
      }
      if (parent.departmentId !== dto.departmentId) {
        throw new BadRequestException(
          'The parent position must belong to the selected department',
        );
      }
    }

    return this.createUnique(() =>
      this.prisma.position.create({
        data: this.compact(dto),
        include: {
          department: { select: { id: true, name: true } },
          team: { select: { id: true, name: true } },
          parentPosition: { select: { id: true, title: true } },
        },
      }),
    );
  }

  async updateCompany(id: string, dto: UpdateCompanyDto) {
    return this.updateUnique(() =>
      this.prisma.company.update({
        where: { id },
        data: this.compact(dto),
      }),
    );
  }

  async updateBranch(id: string, dto: UpdateBranchDto) {
    return this.updateUnique(() =>
      this.prisma.branch.update({
        where: { id },
        data: this.compact(dto),
        include: { company: { select: { id: true, name: true } } },
      }),
    );
  }

  async updateDepartment(id: string, dto: UpdateDepartmentDto) {
    return this.updateUnique(() =>
      this.prisma.department.update({
        where: { id },
        data: this.compact(dto),
        include: {
          company: { select: { id: true, name: true } },
          branch: { select: { id: true, name: true } },
        },
      }),
    );
  }

  async updateTeam(id: string, dto: UpdateTeamDto) {
    return this.updateUnique(() =>
      this.prisma.team.update({
        where: { id },
        data: this.compact(dto),
        include: { department: { select: { id: true, name: true } } },
      }),
    );
  }

  async updatePosition(id: string, dto: UpdatePositionDto) {
    return this.updateUnique(() =>
      this.prisma.position.update({
        where: { id },
        data: this.compact(dto),
        include: {
          department: { select: { id: true, name: true } },
          team: { select: { id: true, name: true } },
          parentPosition: { select: { id: true, title: true } },
        },
      }),
    );
  }

  async deleteCompany(id: string) {
    await this.requireCompany(id);
    const [branches, departments] = await Promise.all([
      this.prisma.branch.count({ where: { companyId: id } }),
      this.prisma.department.count({ where: { companyId: id } }),
    ]);
    this.rejectDeletion(branches + departments > 0);
    return this.deleteRecord(() =>
      this.prisma.company.delete({ where: { id } }),
    );
  }

  async deleteBranch(id: string) {
    const branch = await this.prisma.branch.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!branch) {
      throw new NotFoundException('Branch not found');
    }
    const departments = await this.prisma.department.count({
      where: { branchId: id },
    });
    this.rejectDeletion(departments > 0);
    return this.deleteRecord(() =>
      this.prisma.branch.delete({ where: { id } }),
    );
  }

  async deleteDepartment(id: string) {
    await this.requireDepartment(id);
    const [teams, positions] = await Promise.all([
      this.prisma.team.count({ where: { departmentId: id } }),
      this.prisma.position.count({ where: { departmentId: id } }),
    ]);
    this.rejectDeletion(teams + positions > 0);
    return this.deleteRecord(() =>
      this.prisma.department.delete({ where: { id } }),
    );
  }

  async deleteTeam(id: string) {
    const team = await this.prisma.team.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!team) {
      throw new NotFoundException('Team not found');
    }
    const positions = await this.prisma.position.count({
      where: { teamId: id },
    });
    this.rejectDeletion(positions > 0);
    return this.deleteRecord(() => this.prisma.team.delete({ where: { id } }));
  }

  async deletePosition(id: string) {
    const position = await this.prisma.position.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!position) {
      throw new NotFoundException('Position not found');
    }
    const [children, employees] = await Promise.all([
      this.prisma.position.count({ where: { parentPositionId: id } }),
      this.prisma.employee.count({ where: { positionId: id } }),
    ]);
    this.rejectDeletion(children + employees > 0);
    return this.deleteRecord(() =>
      this.prisma.position.delete({ where: { id } }),
    );
  }

  async createEmployee(dto: CreateEmployeeDto, actorId: string) {
    if (dto.positionId) {
      await this.requirePosition(dto.positionId);
    }
    if (dto.userId) {
      const user = await this.prisma.user.findUnique({
        where: { id: dto.userId },
        select: { id: true, employee: { select: { id: true } } },
      });
      if (!user) {
        throw new NotFoundException('User not found');
      }
      if (user.employee) {
        throw new ConflictException(
          'This user already has an employee profile',
        );
      }
    }

    return this.createUnique(() =>
      this.prisma.$transaction(async (transaction) => {
        const employee = await transaction.employee.create({
          data: {
            employeeNumber: dto.employeeNumber,
            firstName: dto.firstName.trim(),
            lastName: dto.lastName.trim(),
            ...(dto.hiredAt ? { hiredAt: new Date(dto.hiredAt) } : {}),
            ...(dto.userId ? { userId: dto.userId } : {}),
            ...(dto.positionId ? { positionId: dto.positionId } : {}),
          },
          include: {
            position: { select: { id: true, code: true, title: true } },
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
        return employee;
      }),
    );
  }

  async assignEmployeePosition(
    employeeId: string,
    positionId: string | null,
    actorId: string,
  ) {
    if (positionId) {
      await this.requirePosition(positionId);
    }

    return this.updateUnique(() =>
      this.prisma.$transaction(async (transaction) => {
        const employee = await transaction.employee.findUnique({
          where: { id: employeeId },
          select: { id: true, positionId: true },
        });
        if (!employee) {
          throw new NotFoundException('Employee not found');
        }
        const updated = await transaction.employee.update({
          where: { id: employeeId },
          data: { positionId },
          include: {
            position: { select: { id: true, code: true, title: true } },
          },
        });
        if (employee.positionId !== positionId) {
          const positionIds = [employee.positionId, positionId].filter(
            (id): id is string => Boolean(id),
          );
          const changedPositions = await transaction.position.findMany({
            where: { id: { in: positionIds } },
            select: { id: true, title: true },
          });
          const previousTitle =
            changedPositions.find(
              (position) => position.id === employee.positionId,
            )?.title ?? 'Aucun poste';
          const nextTitle =
            changedPositions.find((position) => position.id === positionId)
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
        return updated;
      }),
    );
  }

  private async requireCompany(id: string): Promise<void> {
    if (
      !(await this.prisma.company.findUnique({
        where: { id },
        select: { id: true },
      }))
    ) {
      throw new NotFoundException('Company not found');
    }
  }

  private async requireDepartment(id: string): Promise<void> {
    if (
      !(await this.prisma.department.findUnique({
        where: { id },
        select: { id: true },
      }))
    ) {
      throw new NotFoundException('Department not found');
    }
  }

  private async requirePosition(id: string): Promise<void> {
    if (
      !(await this.prisma.position.findUnique({
        where: { id },
        select: { id: true },
      }))
    ) {
      throw new NotFoundException('Position not found');
    }
  }

  private rejectDeletion(hasDependencies: boolean): void {
    if (hasDependencies) {
      throw new ConflictException(
        'This record is still used by other organization records',
      );
    }
  }

  private compact<T extends object>(dto: T): T {
    return Object.fromEntries(
      Object.entries(dto).filter(
        ([, value]) => value !== undefined && value !== '',
      ),
    ) as T;
  }

  private async createUnique<T>(create: () => Promise<T>): Promise<T> {
    try {
      return await create();
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A record with this code already exists in the selected parent',
        );
      }
      throw error;
    }
  }

  private async updateUnique<T>(update: () => Promise<T>): Promise<T> {
    try {
      return await update();
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A record with this code already exists in the selected parent',
        );
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException('Record not found');
      }
      throw error;
    }
  }

  private async deleteRecord<T>(deleteRecord: () => Promise<T>): Promise<T> {
    try {
      return await deleteRecord();
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException('Record not found');
      }
      throw error;
    }
  }
}
