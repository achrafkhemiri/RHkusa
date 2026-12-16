/**
 * Migration : calcul automatique des soldes de congés.
 *
 *   npm run db:leave-accrual
 *
 * 1. Crée la permission « leave.configure » (types, règles de calcul et soldes)
 *    et l'accorde au rôle HR_MANAGER.
 * 2. Ajoute aux types de congés existants la règle par défaut « Manuel »
 *    (aucun changement de comportement tant que les RH ne la modifient pas).
 * 3. Convertit les soldes existants : droit en jours décimaux, le droit saisi
 *    jusqu'ici devient un ajustement manuel (acquis = 0, report = 0).
 * Le script peut être relancé sans risque.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

interface UpdateResult {
  nModified?: number;
}

async function main() {
  const permission = await prisma.permission.upsert({
    where: { code: 'leave.configure' },
    update: {},
    create: {
      code: 'leave.configure',
      description: 'Configure leave types, balance accrual rules and balances',
    },
  });
  await prisma.permission.updateMany({
    where: { code: 'leave.manage' },
    data: { description: 'Review leave requests and view all balances' },
  });

  const hrRole = await prisma.role.findUnique({
    where: { code: 'HR_MANAGER' },
  });
  if (hrRole) {
    await prisma.rolePermission.upsert({
      where: {
        roleId_permissionId: { roleId: hrRole.id, permissionId: permission.id },
      },
      update: {},
      create: { roleId: hrRole.id, permissionId: permission.id },
    });
  }

  const types = (await prisma.$runCommandRaw({
    update: 'LeaveType',
    updates: [
      {
        q: { accrualMethod: { $exists: false } },
        u: {
          $set: {
            accrualMethod: 'MANUAL',
            accrualDays: 0,
            accrueAtPeriodStart: true,
            prorateOnHire: true,
            maxDaysPerYear: null,
            carryOverMaxDays: null,
          },
        },
        multi: true,
      },
    ],
  })) as UpdateResult;

  const balances = (await prisma.$runCommandRaw({
    update: 'LeaveBalance',
    updates: [
      {
        q: { accruedDays: { $exists: false } },
        u: [
          {
            $set: {
              entitledDays: { $toDouble: '$entitledDays' },
              adjustmentDays: { $toDouble: '$entitledDays' },
              accruedDays: 0.0,
              carriedOverDays: 0.0,
            },
          },
        ],
        multi: true,
      },
    ],
  })) as UpdateResult;

  console.log(
    `Permission leave.configure prête${hrRole ? ' (accordée à HR_MANAGER)' : ''}. ` +
      `Types mis à jour : ${types.nModified ?? 0}. Soldes convertis : ${balances.nModified ?? 0}.`,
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
