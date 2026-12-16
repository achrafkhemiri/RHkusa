/**
 * Migration : suppression des codes de l'organisation
 * (Company, Branch, Department, Team, Position n'ont plus de champ « code »).
 *
 * À lancer AVANT `npm run db:push` :
 *
 *   npm run db:remove-organization-codes
 *   npm run db:push
 *
 * 1. Supprime les index uniques qui portaient sur « code » : sans cela, les nouvelles
 *    entités (créées sans code) entreraient en conflit dans l'ancien index unique.
 * 2. Retire le champ « code » des documents existants.
 * Le script peut être relancé sans risque.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const COLLECTIONS = ['Company', 'Branch', 'Department', 'Team', 'Position'];

interface IndexInfo {
  name: string;
  key: Record<string, number>;
}

interface ListIndexesResult {
  cursor: { firstBatch: IndexInfo[] };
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

async function main() {
  const collections = await existingCollections();
  for (const collection of COLLECTIONS) {
    if (!collections.has(collection)) {
      console.log(`${collection} : collection absente, rien à faire.`);
      continue;
    }

    const indexes = (await prisma.$runCommandRaw({
      listIndexes: collection,
    })) as unknown as ListIndexesResult;
    const codeIndexes = indexes.cursor.firstBatch.filter((index) =>
      Object.keys(index.key).includes('code'),
    );
    for (const index of codeIndexes) {
      await prisma.$runCommandRaw({
        dropIndexes: collection,
        index: index.name,
      });
      console.log(`${collection} : index « ${index.name} » supprimé.`);
    }

    const updated = (await prisma.$runCommandRaw({
      update: collection,
      updates: [
        {
          q: { code: { $exists: true } },
          u: { $unset: { code: '' } },
          multi: true,
        },
      ],
    })) as unknown as { nModified?: number };
    console.log(
      `${collection} : code retiré de ${updated.nModified ?? 0} document(s).`,
    );
  }
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
