/**
 * Valeurs de départ des listes du formulaire employé (niveaux d'études, spécialités,
 * établissements, domaines, expériences, types de contrat, qualifications).
 *
 * Sans effet sur les valeurs déjà présentes : on peut relancer le script sans risque.
 *   npm run db:seed-employee-references
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

// Valeurs de départ des listes du formulaire employé (modifiables depuis l'application)
const employeeReferenceData = {
  degreeLevels: [
    'Baccalauréat',
    'BTS',
    'Licence',
    'Master',
    'Ingénieur',
    'Doctorat',
  ],
  degreeNames: [
    'Génie logiciel',
    'Informatique de gestion',
    'Réseaux et télécommunications',
    'Gestion des ressources humaines',
    'Comptabilité et finance',
    'Marketing',
  ],
  institutions: [
    'ESPRIT',
    'ENIT',
    'INSAT',
    'ISG Tunis',
    'FSEG Tunis',
    'IHEC Carthage',
  ],
  experiences: [
    'Débutant (0-1 an)',
    'Junior (1-3 ans)',
    'Confirmé (3-5 ans)',
    'Senior (5 ans et plus)',
  ],
  contractTypes: ['CDI', 'CDD', 'SIVP', 'Contrat Karama', 'Stage', 'Freelance'],
  qualifications: [
    'Ouvrier',
    'Technicien',
    'Technicien supérieur',
    'Agent de maîtrise',
    'Cadre',
    'Cadre supérieur',
  ],
  skillDomains: {
    Informatique: [
      'Développement web',
      'Développement mobile',
      'DevOps',
      'Data et IA',
      'Réseaux et sécurité',
    ],
    'Gestion et administration': [
      'Ressources humaines',
      'Paie',
      'Comptabilité',
      'Finance',
    ],
    'Commercial et marketing': [
      'Vente',
      'Marketing digital',
      'Relation client',
    ],
  } as Record<string, string[]>,
};

export async function seedEmployeeReferenceData(prisma: PrismaClient) {
  const simpleLists: [string[], (label: string) => Promise<unknown>][] = [
    [
      employeeReferenceData.degreeLevels,
      (label) =>
        prisma.degreeLevel.upsert({
          where: { label },
          update: {},
          create: { label },
        }),
    ],
    [
      employeeReferenceData.degreeNames,
      (label) =>
        prisma.degreeName.upsert({
          where: { label },
          update: {},
          create: { label },
        }),
    ],
    [
      employeeReferenceData.institutions,
      (label) =>
        prisma.institution.upsert({
          where: { label },
          update: {},
          create: { label },
        }),
    ],
    [
      employeeReferenceData.experiences,
      (label) =>
        prisma.experience.upsert({
          where: { label },
          update: {},
          create: { label },
        }),
    ],
    [
      employeeReferenceData.contractTypes,
      (label) =>
        prisma.contractType.upsert({
          where: { label },
          update: {},
          create: { label },
        }),
    ],
    [
      employeeReferenceData.qualifications,
      (label) =>
        prisma.qualification.upsert({
          where: { label },
          update: {},
          create: { label },
        }),
    ],
  ];
  for (const [labels, upsert] of simpleLists) {
    for (const label of labels) {
      await upsert(label);
    }
  }
  for (const [domainLabel, categories] of Object.entries(
    employeeReferenceData.skillDomains,
  )) {
    const domain = await prisma.skillDomain.upsert({
      where: { label: domainLabel },
      update: {},
      create: { label: domainLabel },
    });
    for (const label of categories) {
      await prisma.skillCategory.upsert({
        where: { label },
        update: {},
        create: { label, skillDomainId: domain.id },
      });
    }
  }
}

// Lancement direct : npm run db:seed-employee-references
if (require.main === module) {
  const prisma = new PrismaClient();
  seedEmployeeReferenceData(prisma)
    .then(() => console.log('Listes du formulaire employé initialisées.'))
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
