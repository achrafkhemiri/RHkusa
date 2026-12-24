import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import {
  defaultPermissionsFor,
  IMPLIED_PERMISSIONS,
  PERMISSION_CATALOG,
  PERMISSION_CODES,
  SELF_SERVICE_CODES,
  syncPermissionCatalog,
  withImpliedPermissions,
} from './permission-catalog';

/** Codes de permission cités dans le code (décorateurs, contrôles, routes du frontend). */
const PERMISSION_LITERAL =
  /['"]((?:organization|employee|leave|certificate|training|project|payroll|accounting|legal|role|config|notification)(?:\.[a-z]+)*\.(?:read|manage|create|request|configure|self))['"]/g;

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    const isSource = /\.(ts|html)$/.test(entry.name);
    const isTest = /\.spec\.ts$/.test(entry.name);
    return isSource && !isTest ? [path] : [];
  });
}

function usedCodes(dir: string): Map<string, string> {
  const used = new Map<string, string>();
  for (const file of sourceFiles(dir)) {
    if (file.endsWith('permission-catalog.ts')) continue;
    for (const match of readFileSync(file, 'utf8').matchAll(
      PERMISSION_LITERAL,
    )) {
      if (!used.has(match[1])) used.set(match[1], file);
    }
  }
  return used;
}

describe('catalogue des permissions', () => {
  it('chaque permission exigée par le backend existe dans le catalogue', () => {
    const missing = [...usedCodes(join(__dirname, '..'))].filter(
      ([code]) => !PERMISSION_CODES.includes(code),
    );
    expect(missing).toEqual([]);
  });

  it('chaque permission vérifiée par le frontend existe dans le catalogue', () => {
    const frontend = join(__dirname, '..', '..', '..', 'frontend', 'src');
    const missing = [...usedCodes(frontend)].filter(
      ([code]) => !PERMISSION_CODES.includes(code),
    );
    expect(missing).toEqual([]);
  });

  it('les codes sont uniques et décrits', () => {
    expect(new Set(PERMISSION_CODES).size).toBe(PERMISSION_CODES.length);
    PERMISSION_CATALOG.forEach((entry) =>
      expect(entry.description.length).toBeGreaterThan(5),
    );
  });

  it('la gestion inclut la lecture de la même ressource', () => {
    expect(IMPLIED_PERMISSIONS['employee.manage']).toEqual([
      'employee.all.read',
    ]);
    expect([...withImpliedPermissions(['leave.manage'])].sort()).toEqual([
      'leave.all.read',
      'leave.manage',
    ]);
    // Une ressource sans niveau lecture n'ajoute rien.
    expect([...withImpliedPermissions(['config.manage'])]).toEqual([
      'config.manage',
    ]);
  });

  it('le Responsable RH reçoit tout sauf les permissions réservées ; l’Employé, le libre-service', () => {
    const hr = defaultPermissionsFor('HR_MANAGER');
    expect(hr).toContain('employee.contract.manage');
    expect(hr).not.toContain('config.manage');
    expect(hr).not.toContain('role.manage');
    expect(defaultPermissionsFor('EMPLOYEE')).toEqual([...SELF_SERVICE_CODES]);
  });
});

describe('syncPermissionCatalog', () => {
  function fakePrisma(
    stored: { code: string; description: string }[],
    roles: { code: string; permissions: string[] }[],
  ) {
    const permissions = stored.map((item, index) => ({
      id: `p-${index}`,
      ...item,
    }));
    return {
      permission: {
        findMany: jest.fn().mockResolvedValue(permissions),
        create: jest.fn(
          ({ data }: { data: { code: string; description: string } }) =>
            Promise.resolve({ id: `new-${data.code}`, ...data }),
        ),
        update: jest.fn().mockResolvedValue({}),
      },
      role: {
        findMany: jest.fn().mockResolvedValue(
          roles.map((role) => ({
            id: `role-${role.code}`,
            code: role.code,
            permissions: role.permissions.map((code) => ({
              permission: { code },
            })),
          })),
        ),
      },
      rolePermission: { upsert: jest.fn().mockResolvedValue({}) },
    };
  }

  const granted = (prisma: ReturnType<typeof fakePrisma>, roleId: string) =>
    prisma.rolePermission.upsert.mock.calls
      .map(
        ([args]: [{ create: { roleId: string; permissionId: string } }]) =>
          args.create,
      )
      .filter((grant) => grant.roleId === roleId)
      .map((grant) => grant.permissionId);

  it('crée les nouvelles permissions et les accorde aux rôles qui avaient la permission découpée', async () => {
    const stored = PERMISSION_CATALOG.filter(
      (entry) =>
        !entry.code.startsWith('employee.contract') &&
        !entry.code.startsWith('employee.document'),
    ).map(({ code, description }) => ({ code, description }));
    const prisma = fakePrisma(stored, [
      { code: 'GESTIONNAIRE', permissions: ['employee.manage'] },
      { code: 'LECTEUR', permissions: ['employee.all.read'] },
    ]);

    const result = await syncPermissionCatalog(prisma as never);

    expect(result.created.sort()).toEqual([
      'employee.contract.manage',
      'employee.contract.read',
      'employee.document.manage',
      'employee.document.read',
    ]);
    expect(granted(prisma, 'role-GESTIONNAIRE').sort()).toEqual([
      'new-employee.contract.manage',
      'new-employee.contract.read',
      'new-employee.document.manage',
      'new-employee.document.read',
    ]);
    expect(granted(prisma, 'role-LECTEUR')).toEqual([]);
  });

  it('tient les descriptions à jour sans toucher aux réglages des rôles', async () => {
    const stored = PERMISSION_CATALOG.map(({ code, description }) => ({
      code,
      description:
        code === 'payroll.read' ? 'Ancienne description' : description,
    }));
    const prisma = fakePrisma(stored, [
      { code: 'COMPTABLE', permissions: ['accounting.read'] },
    ]);

    const result = await syncPermissionCatalog(prisma as never);

    expect(result).toEqual({ created: [], updated: ['payroll.read'] });
    expect(prisma.permission.update).toHaveBeenCalledTimes(1);
    expect(prisma.rolePermission.upsert).not.toHaveBeenCalled();
  });

  it('accorde toujours tout au super administrateur', async () => {
    const stored = PERMISSION_CATALOG.map(({ code, description }) => ({
      code,
      description,
    }));
    const prisma = fakePrisma(stored, [
      { code: 'ADMIN', permissions: ['role.read'] },
    ]);

    await syncPermissionCatalog(prisma as never);

    expect(granted(prisma, 'role-ADMIN')).toHaveLength(
      PERMISSION_CODES.length - 1,
    );
  });
});
