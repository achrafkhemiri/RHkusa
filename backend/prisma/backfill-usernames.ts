/**
 * Migration : attribue un nom d'utilisateur aux comptes qui n'en ont pas encore.
 *
 * À lancer AVANT `npm run db:push` (l'index unique sur User.username
 * ne peut pas être créé tant que plusieurs comptes n'ont pas de nom d'utilisateur) :
 *
 *   npm run db:backfill-usernames
 *   npm run db:push
 *
 * Règle : nom.prenom de la fiche employé liée, sinon la partie de l'e-mail avant le @.
 * Le script peut être relancé sans risque : il ne touche que les comptes sans nom d'utilisateur.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import {
  firstAvailableUsername,
  usernameBase,
  usernameBaseFromEmail,
} from '../src/common/username';

const prisma = new PrismaClient();

interface RawUser {
  _id: string;
  email: string;
  username?: string | null;
}

interface RawEmployee {
  userId?: string | null;
  firstName: string;
  lastName: string;
}

interface FindResult<T> {
  cursor: { firstBatch: T[] };
}

async function findAll<T>(
  collection: string,
  filter: object,
  projection: object,
) {
  const result = (await prisma.$runCommandRaw({
    find: collection,
    filter,
    projection,
    batchSize: 100000,
  })) as unknown as FindResult<T>;
  return result.cursor.firstBatch;
}

async function backfill() {
  const users = await findAll<RawUser>('User', {}, { email: 1, username: 1 });
  const taken = new Set(
    users
      .map((user) => user.username)
      .filter((name): name is string => Boolean(name)),
  );
  const missing = users.filter((user) => !user.username);
  if (missing.length === 0) {
    console.log('Tous les comptes ont déjà un nom d’utilisateur.');
    return;
  }

  const employees = await findAll<RawEmployee>(
    'Employee',
    { userId: { $in: missing.map((user) => user._id) } },
    { userId: 1, firstName: 1, lastName: 1 },
  );
  const employeeByUser = new Map(
    employees.map((employee) => [employee.userId, employee]),
  );

  for (const user of missing) {
    const employee = employeeByUser.get(user._id);
    const base =
      (employee && usernameBase(employee.lastName, employee.firstName)) ||
      usernameBaseFromEmail(user.email);
    const username = await firstAvailableUsername(base, (candidate) =>
      Promise.resolve(taken.has(candidate)),
    );
    taken.add(username);
    await prisma.$runCommandRaw({
      update: 'User',
      updates: [{ q: { _id: user._id }, u: { $set: { username } } }],
    });
    console.log(`Compte ${user._id} → ${username}`);
  }
  console.log(`${missing.length} compte(s) mis à jour.`);
}

backfill()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
