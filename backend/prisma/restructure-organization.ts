/**
 * Migration : le « poste » d'un employé devient son rôle ; l'organisation est remplie par les employés.
 *
 *   npx prisma db push
 *   npm run db:restructure
 *
 * Lancer ce script AVANT `npm run db:seed` et avant de démarrer l'API.
 *
 * 1. Employés : copie l'entreprise, le département et l'équipe (déduits de l'ancien poste,
 *    du département principal ou de la branche) directement sur la fiche, puis retire `positionId`.
 * 2. Comptes : les comptes existants n'ont pas à changer de mot de passe (`mustChangePassword = false`).
 * 3. Permissions : supprime les anciennes permissions « user.* » (Gestion des utilisateurs retirée).
 * 4. Supprime les anciennes collections Position, PositionPermission et EmployeeDepartment.
 *
 * Le script peut être relancé sans risque.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const OLD_COLLECTIONS = [
  'PositionPermission',
  'Position',
  'EmployeeDepartment',
];
const OLD_PERMISSIONS = [
  'user.read',
  'user.create',
  'user.update',
  'user.deactivate',
];

interface RawDocument {
  _id: string;
  [key: string]: unknown;
}

interface FindResult {
  cursor: { firstBatch: RawDocument[] };
}

interface CollectionsResult {
  cursor: { firstBatch: { name: string }[] };
}

async function existingCollections(): Promise<Set<string>> {
  const result = (await prisma.$runCommandRaw({
    listCollections: 1,
    nameOnly: true,
  })) as unknown as CollectionsResult;
  return new Set(result.cursor.firstBatch.map((collection) => collection.name));
}

async function findAll(
  collection: string,
  existing: Set<string>,
): Promise<RawDocument[]> {
  if (!existing.has(collection)) return [];
  const result = (await prisma.$runCommandRaw({
    find: collection,
    filter: {},
    batchSize: 1_000_000,
  })) as unknown as FindResult;
  return result.cursor.firstBatch;
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value ? value : null;

async function migrateEmployees(existing: Set<string>): Promise<number> {
  const [employees, assignments, positions, departments, branches] =
    await Promise.all([
      findAll('Employee', existing),
      findAll('EmployeeDepartment', existing),
      findAll('Position', existing),
      findAll('Department', existing),
      findAll('Branch', existing),
    ]);
  const positionById = new Map(positions.map((doc) => [doc._id, doc]));
  const departmentById = new Map(departments.map((doc) => [doc._id, doc]));
  const branchById = new Map(branches.map((doc) => [doc._id, doc]));

  const updates = employees
    .filter(
      (employee) =>
        'positionId' in employee ||
        (employee.companyId === undefined &&
          (assignments.some((a) => a.employeeId === employee._id) ||
            text(employee.branchId))),
    )
    .map((employee) => {
      const own = assignments.filter((a) => a.employeeId === employee._id);
      const position = positionById.get(text(employee.positionId) ?? '');
      const departmentId =
        text(own.find((a) => a.isPrimary === true)?.departmentId) ??
        text(own[0]?.departmentId) ??
        text(position?.departmentId);
      const department = departmentById.get(departmentId ?? '');
      const branch = branchById.get(text(employee.branchId) ?? '');
      const companyId = text(department?.companyId) ?? text(branch?.companyId);
      const teamId =
        position &&
        text(position.teamId) &&
        text(position.departmentId) === departmentId
          ? text(position.teamId)
          : null;

      const set: Record<string, string | null> = {};
      if (employee.companyId === undefined) set.companyId = companyId;
      if (employee.departmentId === undefined) set.departmentId = departmentId;
      if (employee.teamId === undefined) set.teamId = teamId;
      return {
        q: { _id: employee._id },
        u: {
          ...(Object.keys(set).length > 0 ? { $set: set } : {}),
          $unset: { positionId: '' },
        },
      };
    });

  if (updates.length > 0) {
    await prisma.$runCommandRaw({
      update: 'Employee',
      updates,
    });
  }
  return updates.length;
}

async function main() {
  const existing = await existingCollections();

  const employees = await migrateEmployees(existing);

  let accounts = 0;
  if (existing.has('User')) {
    const result = (await prisma.$runCommandRaw({
      update: 'User',
      updates: [
        {
          q: { mustChangePassword: { $exists: false } },
          u: { $set: { mustChangePassword: false } },
          multi: true,
        },
      ],
    })) as { nModified?: number };
    accounts = result.nModified ?? 0;
  }

  const permissions = await prisma.permission.findMany({
    where: { code: { in: OLD_PERMISSIONS } },
    select: { id: true },
  });
  const permissionIds = permissions.map((permission) => permission.id);
  if (permissionIds.length > 0) {
    await prisma.rolePermission.deleteMany({
      where: { permissionId: { in: permissionIds } },
    });
    await prisma.permission.deleteMany({
      where: { id: { in: permissionIds } },
    });
  }

  const dropped: string[] = [];
  for (const collection of OLD_COLLECTIONS) {
    if (existing.has(collection)) {
      await prisma.$runCommandRaw({ drop: collection });
      dropped.push(collection);
    }
  }

  console.log(
    `Fiches employés migrées : ${employees}. Comptes mis à jour : ${accounts}. ` +
      `Permissions user.* supprimées : ${permissionIds.length}. ` +
      `Collections supprimées : ${dropped.join(', ') || 'aucune'}.`,
  );
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
