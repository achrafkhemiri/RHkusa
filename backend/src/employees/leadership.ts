import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Responsabilités d'un employé dans l'organigramme : directeur d'une branche, chef d'un
 * département (manager) et chef d'une équipe. Elles sont indépendantes de son rattachement :
 * un chef peut aussi être membre d'une équipe, ou seulement chef / directeur.
 *
 * Ce sont les champs Branch.directorEmployeeId, Department.managerEmployeeId et
 * Team.leadEmployeeId (ces deux derniers servent aux workflows de validation).
 */
export interface Leadership {
  branchId: string | null;
  departmentId: string | null;
  teamId: string | null;
}

/** Ce que la fiche demande : undefined = inchangé. */
export interface LeadershipInput {
  directedBranchId?: string | null;
  managedDepartmentId?: string | null;
  ledTeamId?: string | null;
}

/** Rattachement de la fiche (après fusion avec l'existant). */
export interface Placement {
  branchId: string | null;
  departmentId: string | null;
  teamId: string | null;
}

type Client = PrismaService | Prisma.TransactionClient;

export const NO_LEADERSHIP: Leadership = {
  branchId: null,
  departmentId: null,
  teamId: null,
};

export function leadershipRequested(input: LeadershipInput): boolean {
  return (
    input.directedBranchId !== undefined ||
    input.managedDepartmentId !== undefined ||
    input.ledTeamId !== undefined
  );
}

export async function currentLeadership(
  prisma: Client,
  employeeId: string,
): Promise<Leadership> {
  const [branch, department, team] = await Promise.all([
    prisma.branch.findFirst({
      where: { directorEmployeeId: employeeId },
      select: { id: true },
    }),
    prisma.department.findFirst({
      where: { managerEmployeeId: employeeId },
      select: { id: true },
    }),
    prisma.team.findFirst({
      where: { leadEmployeeId: employeeId },
      select: { id: true },
    }),
  ]);
  return {
    branchId: branch?.id ?? null,
    departmentId: department?.id ?? null,
    teamId: team?.id ?? null,
  };
}

/**
 * Responsabilités visées après l'enregistrement. Une responsabilité demandée doit être
 * cohérente avec le rattachement (sinon erreur) ; une responsabilité existante qui ne
 * l'est plus (l'employé a changé de branche, de département…) est retirée.
 */
export async function resolveLeadership(
  prisma: Client,
  placement: Placement,
  input: LeadershipInput,
  current: Leadership,
): Promise<Leadership> {
  const target: Leadership = {
    branchId:
      input.directedBranchId !== undefined
        ? input.directedBranchId
        : current.branchId,
    departmentId:
      input.managedDepartmentId !== undefined
        ? input.managedDepartmentId
        : current.departmentId,
    teamId: input.ledTeamId !== undefined ? input.ledTeamId : current.teamId,
  };

  if (target.branchId && target.branchId !== placement.branchId) {
    if (input.directedBranchId !== undefined) {
      throw new BadRequestException(
        'Le directeur de branche doit être rattaché à cette branche.',
      );
    }
    target.branchId = null;
  }

  if (target.departmentId && target.departmentId !== placement.departmentId) {
    if (input.managedDepartmentId !== undefined) {
      throw new BadRequestException(
        'Le chef de département doit être rattaché à ce département.',
      );
    }
    target.departmentId = null;
  }

  if (target.teamId) {
    const team = await prisma.team.findUnique({
      where: { id: target.teamId },
      select: { departmentId: true },
    });
    if (!team) {
      throw new NotFoundException('Équipe introuvable');
    }
    const consistent =
      team.departmentId === placement.departmentId &&
      (!placement.teamId || placement.teamId === target.teamId);
    if (!consistent) {
      if (input.ledTeamId !== undefined) {
        throw new BadRequestException(
          'Le chef d’équipe doit être rattaché au département de l’équipe, et ne pas être membre d’une autre équipe.',
        );
      }
      target.teamId = null;
    }
  }

  return target;
}

/** Enregistre les responsabilités : l'employé remplace l'éventuel titulaire précédent. */
export async function applyLeadership(
  transaction: Prisma.TransactionClient,
  employeeId: string,
  target: Leadership,
): Promise<void> {
  await transaction.branch.updateMany({
    where: {
      directorEmployeeId: employeeId,
      ...(target.branchId ? { id: { not: target.branchId } } : {}),
    },
    data: { directorEmployeeId: null },
  });
  if (target.branchId) {
    await transaction.branch.update({
      where: { id: target.branchId },
      data: { directorEmployeeId: employeeId },
    });
  }

  await transaction.department.updateMany({
    where: {
      managerEmployeeId: employeeId,
      ...(target.departmentId ? { id: { not: target.departmentId } } : {}),
    },
    data: { managerEmployeeId: null },
  });
  if (target.departmentId) {
    await transaction.department.update({
      where: { id: target.departmentId },
      data: { managerEmployeeId: employeeId },
    });
  }

  await transaction.team.updateMany({
    where: {
      leadEmployeeId: employeeId,
      ...(target.teamId ? { id: { not: target.teamId } } : {}),
    },
    data: { leadEmployeeId: null },
  });
  if (target.teamId) {
    await transaction.team.update({
      where: { id: target.teamId },
      data: { leadEmployeeId: employeeId },
    });
  }
}

export function sameLeadership(a: Leadership, b: Leadership): boolean {
  return (
    a.branchId === b.branchId &&
    a.departmentId === b.departmentId &&
    a.teamId === b.teamId
  );
}

/** Le département est obligatoire, sauf pour un directeur de branche. */
export function assertDepartmentOrDirector(
  placement: Placement,
  target: Leadership,
): void {
  if (!placement.departmentId && !target.branchId) {
    throw new BadRequestException(
      'Le département est obligatoire (sauf pour un directeur de branche).',
    );
  }
}
