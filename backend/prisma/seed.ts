import 'dotenv/config';
import { AccountCategory, PrismaClient, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import {
  firstAvailableUsername,
  usernameBaseFromEmail,
} from '../src/common/username';
import { seedEmployeeReferenceData } from './employee-reference-data';
import { ensureLeadershipRoles } from '../src/roles/leadership-roles';

const prisma = new PrismaClient();

const permissions = [
  ['role.read', 'Voir les rôles et leurs permissions'],
  ['role.create', 'Créer des rôles'],
  ['role.manage', 'Modifier les permissions des rôles'],
  [
    'organization.read',
    'Voir l’organisation (entreprises, branches, départements, équipes)',
  ],
  [
    'organization.manage',
    'Gérer les entreprises, branches, départements, équipes et postes',
  ],
  ['employee.read', 'Voir sa fiche et les fiches des employés'],
  [
    'employee.manage',
    'Gérer les employés, leurs comptes, contrats et documents',
  ],
  ['leave.read', 'Voir les types de congé, soldes, demandes et le calendrier'],
  ['leave.request', 'Demander et annuler ses propres congés'],
  ['leave.manage', 'Traiter les demandes de congé et voir tous les soldes'],
  [
    'leave.configure',
    'Paramétrer les types de congé, règles d’acquisition et soldes',
  ],
  ['notification.read', 'Voir et gérer ses notifications'],
  ['certificate.read', 'Voir et générer les attestations des employés'],
  [
    'certificate.manage',
    'Gérer les modèles et traiter les demandes d’attestation',
  ],
  ['certificate.request', 'Demander ses propres attestations'],
  ['payroll.read', 'Voir les salaires, périodes de paie et bulletins'],
  ['payroll.manage', 'Gérer les salaires, calculer et valider la paie'],
  ['accounting.read', 'Voir les comptes, journaux et mouvements financiers'],
  ['accounting.manage', 'Gérer les comptes, journaux et écritures comptables'],
  ['legal.read', 'Voir les dossiers, documents et échéances juridiques'],
  ['legal.manage', 'Gérer les dossiers, documents et échéances juridiques'],
  ['project.read', 'Voir ses projets et le tableau de bord des projets'],
  ['project.manage', 'Créer, modifier et archiver tous les projets'],
  [
    'project.self',
    'Voir ses projets et tâches, changer le statut de ses tâches',
  ],
  [
    'training.read',
    'Voir le catalogue de formations, ses inscriptions et demandes',
  ],
  [
    'training.manage',
    'Gérer les formations, inscriptions et demandes de formation',
  ],
  [
    'config.manage',
    'Configuration (super administrateur) : listes de référence, congés, jours fériés, horaires, workflows',
  ],
] as const;

type PermissionCode = (typeof permissions)[number][0];

/** Réservées au super administrateur : jamais accordées par défaut à un autre rôle. */
const SUPER_ADMIN_ONLY: PermissionCode[] = [
  'config.manage',
  'role.read',
  'role.create',
  'role.manage',
];

/** Accès de base de tout employé. */
const EMPLOYEE_DEFAULTS: PermissionCode[] = [
  'leave.read',
  'leave.request',
  'certificate.request',
  'employee.read',
  'notification.read',
  'project.read',
  'project.self',
  'training.read',
];

const starterAccounts = [
  {
    code: '1000',
    name: 'Capitaux propres',
    category: AccountCategory.EQUITY,
  },
  {
    code: '4010',
    name: 'Fournisseurs et dettes',
    category: AccountCategory.LIABILITY,
  },
  {
    code: '4110',
    name: 'Clients et créances',
    category: AccountCategory.ASSET,
  },
  {
    code: '5120',
    name: 'Banque',
    category: AccountCategory.ASSET,
  },
  {
    code: '5300',
    name: 'Caisse',
    category: AccountCategory.ASSET,
  },
  {
    code: '6000',
    name: "Charges d'exploitation",
    category: AccountCategory.EXPENSE,
  },
  {
    code: '6410',
    name: 'Charges de personnel',
    category: AccountCategory.EXPENSE,
  },
  {
    code: '7000',
    name: "Produits d'exploitation",
    category: AccountCategory.REVENUE,
  },
] as const;

const starterJournals = [
  { code: 'GEN', name: 'Journal général' },
  { code: 'BNK', name: 'Journal de banque' },
  { code: 'CSH', name: 'Journal de caisse' },
] as const;

const leaveTypes = [
  {
    code: 'ANNUAL',
    name: 'Congé annuel',
    description: 'Congé payé déduit du solde disponible',
    isPaid: true,
    tracksBalance: true,
    // 1,5 jour acquis à la fin de chaque mois travaillé (modifiable par les RH)
    accrualMethod: 'MONTHLY',
    accrualDays: 1.5,
    accrueAtPeriodStart: false,
  },
  {
    code: 'SICK',
    name: 'Congé maladie',
    description: 'Congé maladie déduit du solde disponible',
    isPaid: true,
    tracksBalance: true,
    // 3 jours par an (modifiable par les RH)
    accrualMethod: 'ANNUAL',
    accrualDays: 3,
  },
  {
    code: 'UNPAID',
    name: 'Congé sans solde',
    description: 'Congé non rémunéré sans déduction de solde',
    isPaid: false,
    tracksBalance: false,
  },
] as const;

const certificateTemplates = [
  {
    code: 'WORK_CERTIFICATE',
    name: 'Attestation de travail',
    description:
      'Atteste que l’employé travaille actuellement dans l’entreprise.',
    body: 'Nous soussignés, {{organization.company}}, sis {{organization.companyAddress}}, attestons que {{employee.fullName}} (matricule {{employee.employeeNumber}}, CIN {{employee.cin}}) est employé(e) au sein de notre entreprise depuis le {{employee.hiredAt}}, en qualité de {{employee.position}}, sous contrat {{employee.contractType}}.\n\nLa présente attestation est délivrée à l’intéressé(e) pour servir et valoir ce que de droit.\n\nFait le {{certificate.issueDate}}.',
  },
  {
    code: 'PRESENCE_CERTIFICATE',
    name: 'Attestation de présence',
    description:
      'Atteste que l’employé est présent et exerce effectivement ses fonctions.',
    body: 'Nous soussignés, {{organization.company}}, sis {{organization.companyAddress}}, attestons que {{employee.fullName}} (matricule {{employee.employeeNumber}}), {{employee.position}} au département {{organization.department}}, est présent(e) et exerce effectivement ses fonctions au sein de notre entreprise à la date du {{certificate.issueDate}}.\n\nLa présente attestation est délivrée à l’intéressé(e) pour servir et valoir ce que de droit.\n\nFait le {{certificate.issueDate}}.',
  },
  {
    code: 'INTERNSHIP_CERTIFICATE',
    name: 'Attestation de stage',
    description: 'Atteste qu’un stagiaire effectue ou a effectué un stage.',
    body: 'Nous soussignés, {{organization.company}}, sis {{organization.companyAddress}}, attestons que {{employee.fullName}} (CIN {{employee.cin}}) a effectué un stage au sein du département {{organization.department}} du {{contract.startDate}} au {{contract.endDate}}.\n\nObjet du stage : {{certificate.reason}}.\n\nLa présente attestation est délivrée à l’intéressé(e) pour servir et valoir ce que de droit.\n\nFait le {{certificate.issueDate}}.',
  },
  {
    code: 'TRAINING_CERTIFICATE',
    name: 'Attestation de formation',
    description:
      'Atteste qu’une formation a été suivie (indiquez l’intitulé de la formation dans le motif).',
    body: 'Nous soussignés, {{organization.company}}, sis {{organization.companyAddress}}, attestons que {{employee.fullName}} (matricule {{employee.employeeNumber}}), {{employee.position}}, a suivi la formation suivante, organisée par notre entreprise : {{certificate.reason}}.\n\nLa présente attestation est délivrée à l’intéressé(e) pour servir et valoir ce que de droit.\n\nFait le {{certificate.issueDate}}.',
  },
  {
    code: 'EXPERIENCE_CERTIFICATE',
    name: 'Attestation d’expérience professionnelle',
    description:
      'Décrit l’expérience acquise dans l’entreprise (poste, période, contrat).',
    body: 'Nous soussignés, {{organization.company}}, sis {{organization.companyAddress}}, attestons que {{employee.fullName}} (CIN {{employee.cin}}) exerce au sein de notre entreprise depuis le {{employee.hiredAt}} les fonctions de {{employee.position}} au département {{organization.department}}, sous contrat {{employee.contractType}} (du {{contract.startDate}} à {{contract.endDate}}).\n\nDurant cette période, l’intéressé(e) a acquis une expérience professionnelle dans les missions relevant de ce poste.\n\nLa présente attestation est délivrée à l’intéressé(e) pour servir et valoir ce que de droit.\n\nFait le {{certificate.issueDate}}.',
  },
  {
    code: 'SALARY_CERTIFICATE',
    name: 'Attestation de salaire',
    description:
      'Indique le salaire mensuel brut en vigueur (paramétré dans la paie).',
    body: 'Nous soussignés, {{organization.company}}, sis {{organization.companyAddress}}, attestons que {{employee.fullName}} (matricule {{employee.employeeNumber}}, CIN {{employee.cin}}), employé(e) en qualité de {{employee.position}} depuis le {{employee.hiredAt}}, perçoit un salaire mensuel brut de {{employee.monthlyGrossSalary}}.\n\nLa présente attestation est délivrée à l’intéressé(e) pour servir et valoir ce que de droit.\n\nFait le {{certificate.issueDate}}.',
  },
  {
    code: 'MEDICAL_FITNESS_CERTIFICATE',
    name: 'Attestation d’aptitude médicale',
    description:
      'À délivrer uniquement après la visite de la médecine du travail (le RH vérifie l’avis d’aptitude avant d’approuver).',
    body: 'Nous soussignés, {{organization.company}}, sis {{organization.companyAddress}}, attestons que {{employee.fullName}} (matricule {{employee.employeeNumber}}), {{employee.position}}, a été déclaré(e) apte à occuper son poste à l’issue de la visite de la médecine du travail, selon l’avis transmis au service des ressources humaines.\n\nLa présente attestation est délivrée à l’intéressé(e) pour servir et valoir ce que de droit.\n\nFait le {{certificate.issueDate}}.',
  },
  {
    code: 'SALARY_DOMICILIATION_CERTIFICATE',
    name: 'Attestation de domiciliation de salaire',
    description:
      'Pour une banque : l’entreprise s’engage à virer le salaire sur le compte indiqué dans le motif.',
    body: 'Nous soussignés, {{organization.company}}, sis {{organization.companyAddress}}, attestons que {{employee.fullName}} (CIN {{employee.cin}}), employé(e) en qualité de {{employee.position}} depuis le {{employee.hiredAt}}, perçoit son salaire par virement et nous nous engageons à le domicilier sur le compte suivant : {{certificate.reason}}, sauf instruction contraire de l’intéressé(e) ou fin de contrat.\n\nLa présente attestation est délivrée à l’intéressé(e) pour servir et valoir ce que de droit.\n\nFait le {{certificate.issueDate}}.',
  },
  {
    code: 'END_OF_CONTRACT_CERTIFICATE',
    name: 'Attestation de fin de contrat',
    description:
      'Certificat de travail remis à la fin du contrat (période et poste occupé).',
    body: 'Nous soussignés, {{organization.company}}, sis {{organization.companyAddress}}, certifions avoir employé {{employee.fullName}} (CIN {{employee.cin}}) du {{contract.startDate}} au {{contract.endDate}}, en qualité de {{employee.position}}, sous contrat {{employee.contractType}}.\n\nL’intéressé(e) nous quitte libre de tout engagement.\n\nLa présente attestation est délivrée à l’intéressé(e) pour servir et valoir ce que de droit.\n\nFait le {{certificate.issueDate}}.',
  },
  {
    code: 'CNSS_AFFILIATION_CERTIFICATE',
    name: 'Attestation d’affiliation à la CNSS',
    description:
      'Atteste que l’employé est déclaré à la sécurité sociale par l’entreprise.',
    body: 'Nous soussignés, {{organization.company}}, sis {{organization.companyAddress}}, attestons que {{employee.fullName}} (matricule {{employee.employeeNumber}}, CIN {{employee.cin}}), employé(e) depuis le {{employee.hiredAt}}, est déclaré(e) par notre entreprise auprès de la Caisse nationale de sécurité sociale (CNSS).\n\nLa présente attestation est délivrée à l’intéressé(e) pour servir et valoir ce que de droit.\n\nFait le {{certificate.issueDate}}.',
  },
] as const;

async function seed() {
  const email = process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.INITIAL_ADMIN_PASSWORD;

  if (!email || !password || password.length < 12) {
    throw new Error(
      'Set INITIAL_ADMIN_EMAIL and an INITIAL_ADMIN_PASSWORD of at least 12 characters in .env',
    );
  }

  // Les permissions par défaut ne sont posées que sur un rôle nouveau ou pour une permission
  // nouvelle : ce que le super administrateur a réglé dans « Rôles et permissions » est gardé.
  const hrRoleIsNew = !(await prisma.role.findUnique({
    where: { code: 'HR_MANAGER' },
  }));
  const role = await prisma.role.upsert({
    where: { code: 'HR_MANAGER' },
    update: {},
    create: { code: 'HR_MANAGER', name: 'Responsable RH' },
  });

  // Le super administrateur a toujours toutes les permissions. Le nom choisi dans
  // « Rôles et permissions » est gardé (update vide).
  const adminRole = await prisma.role.upsert({
    where: { code: 'ADMIN' },
    update: {},
    create: { code: 'ADMIN', name: 'Super administrateur' },
  });

  const employeeRoleIsNew = !(await prisma.role.findUnique({
    where: { code: 'EMPLOYEE' },
  }));
  const employeeRole = await prisma.role.upsert({
    where: { code: 'EMPLOYEE' },
    update: {},
    create: { code: 'EMPLOYEE', name: 'Employé' },
  });

  const grant = (roleId: string, permissionId: string) =>
    prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId, permissionId } },
      update: {},
      create: { roleId, permissionId },
    });

  for (const [code, description] of permissions) {
    const isNewPermission = !(await prisma.permission.findUnique({
      where: { code },
    }));
    const permission = await prisma.permission.upsert({
      where: { code },
      update: { description },
      create: { code, description },
    });

    await grant(adminRole.id, permission.id);
    if ((hrRoleIsNew || isNewPermission) && !SUPER_ADMIN_ONLY.includes(code)) {
      await grant(role.id, permission.id);
    }
    if (
      (employeeRoleIsNew || isNewPermission) &&
      EMPLOYEE_DEFAULTS.includes(code)
    ) {
      await grant(employeeRole.id, permission.id);
    }
  }

  // Rôles de responsabilité (directeur de branche, chef de département, chef d'équipe).
  await ensureLeadershipRoles(prisma);

  for (const account of starterAccounts) {
    await prisma.account.upsert({
      where: { code: account.code },
      update: {},
      create: account,
    });
  }

  for (const journal of starterJournals) {
    await prisma.journal.upsert({
      where: { code: journal.code },
      update: {},
      create: journal,
    });
  }

  for (const leaveType of leaveTypes) {
    await prisma.leaveType.upsert({
      where: { code: leaveType.code },
      update: {
        name: leaveType.name,
        description: leaveType.description,
      },
      create: leaveType,
    });
  }

  for (const template of certificateTemplates) {
    await prisma.certificateTemplate.upsert({
      where: { code: template.code },
      update: {},
      create: template,
    });
  }

  await seedEmployeeReferenceData(prisma);
  await seedWorkCalendar();

  let admin = await prisma.user.findUnique({ where: { email } });
  if (!admin) {
    const username = await firstAvailableUsername(
      usernameBaseFromEmail(email),
      async (candidate) =>
        (await prisma.user.count({ where: { username: candidate } })) > 0,
    );
    admin = await prisma.user.create({
      data: {
        email,
        username,
        passwordHash: await argon2.hash(password),
        status: UserStatus.ACTIVE,
      },
    });
  }

  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: admin.id, roleId: adminRole.id } },
    update: {},
    create: { userId: admin.id, roleId: adminRole.id },
  });

  console.log(`Seed completed for ${email}`);
}

/**
 * Jours fériés tunisiens à date fixe et horaire standard, seulement s'il n'y en a pas encore.
 * Les fêtes religieuses (Aïd, Mouled, Ras El Am El Hijri) changent chaque année :
 * l'administrateur les ajoute dans Configuration › Congés.
 */
async function seedWorkCalendar() {
  if ((await prisma.publicHoliday.count()) === 0) {
    const fixed: [string, number, number][] = [
      ['Jour de l’an', 1, 1],
      ['Fête de l’indépendance', 3, 20],
      ['Journée des martyrs', 4, 9],
      ['Fête du travail', 5, 1],
      ['Fête de la République', 7, 25],
      ['Fête de la femme', 8, 13],
      ['Fête de l’évacuation', 10, 15],
      ['Fête de la Révolution', 12, 17],
    ];
    await prisma.publicHoliday.createMany({
      data: fixed.map(([name, month, day]) => ({
        name,
        date: new Date(Date.UTC(2000, month - 1, day)),
        isRecurring: true,
      })),
    });
  }
  if ((await prisma.workSchedule.count()) === 0) {
    await prisma.workSchedule.create({
      data: {
        name: 'Horaire standard',
        isStandard: true,
        workingDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
        startTime: '08:00',
        endTime: '12:00',
        hasDoubleSession: true,
        afternoonStartTime: '13:00',
        afternoonEndTime: '17:00',
        dayOverrides: [],
      },
    });
  }
}

seed()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
