import { Prisma, PrismaClient } from '@prisma/client';

/**
 * Catalogue des permissions : la seule liste de référence.
 *
 * Synchronisé à chaque démarrage de l'application (syncPermissionCatalog) : une permission
 * ajoutée ici existe aussitôt en base, sa description est tenue à jour, et le test
 * « permission-catalog.spec » échoue si le code exige une permission absente du catalogue.
 *
 * Chaque ressource se règle par niveau : Aucun accès, Lecture seule, ou Lecture et gestion
 * (la gestion inclut toujours la lecture).
 */

export interface PermissionEntry {
  code: string;
  description: string;
}

export interface PermissionResource {
  key: string;
  label: string;
  hint?: string;
  /** Niveau « Lecture seule » ; null quand la ressource n'a qu'un niveau d'action. */
  read: PermissionEntry | null;
  /** Niveau « Lecture et gestion ». */
  manage: PermissionEntry;
  /** Jamais accordée par défaut à un autre rôle que le super administrateur. */
  superAdminOnly?: boolean;
  /**
   * Nouvelle permission issue d'un découpage : à sa création, elle est accordée aux rôles
   * qui avaient l'une de ces permissions (aucun rôle ne perd un droit).
   */
  migrateFrom?: string[];
}

export interface PermissionModule {
  key: string;
  label: string;
  resources: PermissionResource[];
}

export const PERMISSION_MODULES: PermissionModule[] = [
  {
    key: 'organization',
    label: 'Organisation',
    resources: [
      {
        key: 'organization',
        label: 'Structure de l’entreprise',
        hint: 'Entreprises, branches, départements et équipes',
        read: {
          code: 'organization.read',
          description:
            'Voir l’organisation (entreprises, branches, départements, équipes)',
        },
        manage: {
          code: 'organization.manage',
          description:
            'Gérer les entreprises, branches, départements, équipes et leurs responsables',
        },
      },
    ],
  },
  {
    key: 'employee',
    label: 'Employés',
    resources: [
      {
        key: 'employee',
        label: 'Fiches et comptes des employés',
        hint: 'Annuaire, fiches, historique et comptes d’accès',
        read: {
          code: 'employee.all.read',
          description:
            'Voir l’annuaire, les fiches et l’historique de tous les employés',
        },
        manage: {
          code: 'employee.manage',
          description:
            'Créer, modifier et désactiver les employés et leurs comptes',
        },
      },
      {
        key: 'employee.contract',
        label: 'Contrats',
        read: {
          code: 'employee.contract.read',
          description: 'Voir les contrats de tous les employés',
        },
        manage: {
          code: 'employee.contract.manage',
          description: 'Ajouter, modifier et supprimer les contrats',
        },
        migrateFrom: ['employee.manage'],
      },
      {
        key: 'employee.document',
        label: 'Documents',
        read: {
          code: 'employee.document.read',
          description: 'Voir et télécharger les documents de tous les employés',
        },
        manage: {
          code: 'employee.document.manage',
          description: 'Déposer et supprimer les documents des employés',
        },
        migrateFrom: ['employee.manage'],
      },
      {
        key: 'resignation',
        label: 'Démissions',
        hint: 'Procédures de démission : préavis, passation et clôture',
        read: {
          code: 'resignation.read',
          description: 'Voir les procédures de démission des employés',
        },
        manage: {
          code: 'resignation.manage',
          description:
            'Lancer, suivre et clôturer les procédures de démission (dates, passation)',
        },
        migrateFrom: ['employee.manage'],
      },
    ],
  },
  {
    key: 'leave',
    label: 'Congés',
    resources: [
      {
        key: 'leave',
        label: 'Demandes et soldes de tous',
        hint: 'Demandes, soldes, échéances et planning de tous les employés',
        read: {
          code: 'leave.all.read',
          description:
            'Voir les demandes, soldes, échéances et le planning de tous les employés',
        },
        manage: {
          code: 'leave.manage',
          description:
            'Traiter les demandes de congé et envoyer les rappels d’échéance',
        },
      },
      {
        key: 'leave.balance',
        label: 'Ajustement des soldes',
        read: null,
        manage: {
          code: 'leave.configure',
          description: 'Saisir et ajuster les soldes de congé des employés',
        },
      },
      {
        key: 'leave.event',
        label: 'Événements du calendrier',
        hint: 'Les employés voient toujours les événements qui les concernent',
        read: null,
        manage: {
          code: 'leave.event.manage',
          description:
            'Créer, modifier et supprimer les événements du calendrier',
        },
        migrateFrom: ['leave.manage'],
      },
    ],
  },
  {
    key: 'certificate',
    label: 'Attestations',
    resources: [
      {
        key: 'certificate',
        label: 'Attestations des employés',
        hint: 'Modèles, génération et demandes d’attestation',
        read: {
          code: 'certificate.read',
          description:
            'Voir les modèles et les demandes, générer les attestations des employés',
        },
        manage: {
          code: 'certificate.manage',
          description:
            'Gérer les modèles et traiter les demandes d’attestation',
        },
      },
    ],
  },
  {
    key: 'jobsheet',
    label: 'Fiches fonctionnelles',
    resources: [
      {
        key: 'jobsheet',
        label: 'Fiches fonctionnelles et attributions',
        hint: 'Catégories, fiches (postes, missions, procédures…) et leur attribution aux employés',
        read: {
          code: 'jobsheet.read',
          description:
            'Voir les fiches fonctionnelles et les fiches attribuées aux employés',
        },
        manage: {
          code: 'jobsheet.manage',
          description:
            'Créer, modifier, archiver les fiches fonctionnelles et les attribuer aux employés',
        },
      },
    ],
  },
  {
    key: 'training',
    label: 'Formation',
    resources: [
      {
        key: 'training',
        label: 'Formations, inscriptions et demandes de tous',
        hint: 'Catalogue complet, inscriptions, demandes, hors catalogue et historique',
        read: {
          code: 'training.all.read',
          description:
            'Voir toutes les formations, inscriptions, demandes et l’historique',
        },
        manage: {
          code: 'training.manage',
          description:
            'Gérer les formations, inscriptions et demandes de formation',
        },
      },
    ],
  },
  {
    key: 'project',
    label: 'Projets',
    resources: [
      {
        key: 'project',
        label: 'Tous les projets',
        hint: 'Chacun voit toujours les projets dont il est membre',
        read: {
          code: 'project.all.read',
          description:
            'Voir tous les projets (y compris archivés) et leurs tâches',
        },
        manage: {
          code: 'project.manage',
          description: 'Créer, modifier et archiver tous les projets',
        },
      },
    ],
  },
  {
    key: 'payroll',
    label: 'Paie',
    resources: [
      {
        key: 'payroll',
        label: 'Paie',
        hint: 'Salaires, périodes de paie et bulletins',
        read: {
          code: 'payroll.read',
          description: 'Voir les salaires, périodes de paie et bulletins',
        },
        manage: {
          code: 'payroll.manage',
          description: 'Gérer les salaires, calculer et valider la paie',
        },
      },
    ],
  },
  {
    key: 'accounting',
    label: 'Comptabilité',
    resources: [
      {
        key: 'accounting',
        label: 'Comptabilité',
        hint: 'Comptes, journaux, écritures et mouvements',
        read: {
          code: 'accounting.read',
          description: 'Voir les comptes, journaux et mouvements financiers',
        },
        manage: {
          code: 'accounting.manage',
          description: 'Gérer les comptes, journaux et écritures comptables',
        },
      },
    ],
  },
  {
    key: 'legal',
    label: 'Juridique',
    resources: [
      {
        key: 'legal',
        label: 'Dossiers juridiques',
        hint: 'Dossiers, documents et échéances',
        read: {
          code: 'legal.read',
          description: 'Voir les dossiers, documents et échéances juridiques',
        },
        manage: {
          code: 'legal.manage',
          description: 'Gérer les dossiers, documents et échéances juridiques',
        },
      },
    ],
  },
  {
    key: 'administration',
    label: 'Administration',
    resources: [
      {
        key: 'role',
        label: 'Rôles et permissions',
        read: {
          code: 'role.read',
          description: 'Voir les rôles et leurs permissions',
        },
        manage: {
          code: 'role.manage',
          description:
            'Renommer les rôles, régler leurs permissions et les supprimer',
        },
        superAdminOnly: true,
      },
      {
        key: 'role.create',
        label: 'Création de rôles',
        read: null,
        manage: { code: 'role.create', description: 'Créer des rôles' },
        superAdminOnly: true,
      },
      {
        key: 'config',
        label: 'Configuration',
        hint: 'Listes de référence, types de congé, jours fériés, horaires, workflows, règles des projets',
        read: null,
        manage: {
          code: 'config.manage',
          description:
            'Configuration (super administrateur) : listes de référence, congés, jours fériés, horaires, workflows',
        },
        superAdminOnly: true,
      },
    ],
  },
];

/**
 * Libre-service : accordé automatiquement à tout employé actif, quel que soit son rôle
 * (sa fiche, ses congés, ses attestations, ses projets, ses formations, ses notifications).
 * Ces droits portent sur ses propres données ; voir celles des autres demande une permission ci-dessus.
 */
export const SELF_SERVICE_PERMISSIONS: PermissionEntry[] = [
  { code: 'employee.read', description: 'Voir sa propre fiche employé' },
  {
    code: 'leave.read',
    description:
      'Voir les types de congé, ses soldes, ses demandes et le calendrier',
  },
  { code: 'leave.request', description: 'Demander et annuler ses congés' },
  {
    code: 'certificate.request',
    description: 'Demander ses propres attestations',
  },
  {
    code: 'resignation.request',
    description: 'Déposer et suivre sa propre démission',
  },
  {
    code: 'project.read',
    description: 'Voir ses projets et le tableau de bord des projets',
  },
  {
    code: 'project.self',
    description: 'Voir ses tâches et en changer le statut',
  },
  {
    code: 'training.read',
    description:
      'Voir le catalogue de formations, ses inscriptions et ses demandes',
  },
  {
    code: 'jobsheet.self',
    description: 'Consulter ses fiches fonctionnelles',
  },
  { code: 'notification.read', description: 'Voir et gérer ses notifications' },
];

export const SELF_SERVICE_CODES: readonly string[] =
  SELF_SERVICE_PERMISSIONS.map((entry) => entry.code);

export type PermissionLevel = 'read' | 'manage' | 'self';

/** Une permission du catalogue avec sa place (module, ressource, niveau). */
export interface CatalogPermission extends PermissionEntry {
  module: string;
  moduleLabel: string;
  resource: string;
  resourceLabel: string;
  resourceHint: string | null;
  level: PermissionLevel;
  superAdminOnly: boolean;
  migrateFrom: string[];
}

export const PERMISSION_CATALOG: CatalogPermission[] = [
  ...PERMISSION_MODULES.flatMap((module) =>
    module.resources.flatMap((resource) =>
      (
        [
          ['read', resource.read],
          ['manage', resource.manage],
        ] as const
      )
        .filter(
          (pair): pair is readonly ['read' | 'manage', PermissionEntry] =>
            pair[1] !== null,
        )
        .map(([level, entry]) => ({
          ...entry,
          module: module.key,
          moduleLabel: module.label,
          resource: resource.key,
          resourceLabel: resource.label,
          resourceHint: resource.hint ?? null,
          level,
          superAdminOnly: resource.superAdminOnly ?? false,
          migrateFrom: resource.migrateFrom ?? [],
        })),
    ),
  ),
  ...SELF_SERVICE_PERMISSIONS.map((entry) => ({
    ...entry,
    module: 'self',
    moduleLabel: 'Libre-service',
    resource: entry.code,
    resourceLabel: entry.description,
    resourceHint: null,
    level: 'self' as const,
    superAdminOnly: false,
    migrateFrom: [],
  })),
];

export const PERMISSION_CODES: readonly string[] = PERMISSION_CATALOG.map(
  (entry) => entry.code,
);

/**
 * Permissions qu'on peut ajouter à une personne en plus de son rôle : tout le catalogue
 * réglable, sauf le libre-service (déjà accordé) et les accès réservés au super administrateur
 * (rôles, configuration), qui ne s'accordent que par un rôle.
 */
export const PERSONAL_EXTRA_CODES: ReadonlySet<string> = new Set(
  PERMISSION_CATALOG.filter(
    (entry) => entry.level !== 'self' && !entry.superAdminOnly,
  ).map((entry) => entry.code),
);

/** La gestion inclut la lecture : « x.manage » donne aussi le niveau lecture de la même ressource. */
export const IMPLIED_PERMISSIONS: Readonly<Record<string, string[]>> =
  Object.fromEntries(
    PERMISSION_MODULES.flatMap((module) =>
      module.resources
        .filter((resource) => resource.read)
        .map((resource) => [resource.manage.code, [resource.read!.code]]),
    ),
  );

/** Ajoute les permissions incluses (lecture d'une ressource gérée). */
export function withImpliedPermissions(codes: Iterable<string>): Set<string> {
  const result = new Set(codes);
  for (const code of [...result]) {
    IMPLIED_PERMISSIONS[code]?.forEach((implied) => result.add(implied));
  }
  return result;
}

/** Permissions par défaut d'un rôle système nouvellement créé. */
export function defaultPermissionsFor(roleCode: string): string[] {
  if (roleCode === 'HR_MANAGER') {
    return PERMISSION_CATALOG.filter((entry) => !entry.superAdminOnly).map(
      (entry) => entry.code,
    );
  }
  if (roleCode === 'EMPLOYEE') return [...SELF_SERVICE_CODES];
  return [];
}

type CatalogClient = Pick<
  PrismaClient | Prisma.TransactionClient,
  'permission' | 'role' | 'rolePermission'
>;

export interface CatalogSyncResult {
  created: string[];
  updated: string[];
}

/**
 * Met la base à jour avec le catalogue : crée les permissions manquantes, corrige les
 * descriptions, accorde tout au super administrateur, et pour une permission nouvelle :
 * - aux rôles qui avaient la permission découpée (migrateFrom) ;
 * - au Responsable RH (sauf réservées) et à l'Employé (libre-service) ;
 * - à tous les rôles de grantDefaultsTo (rôles système tout juste créés), toutes ses permissions par défaut.
 * Un réglage fait dans « Rôles et permissions » n'est jamais retiré.
 */
export async function syncPermissionCatalog(
  prisma: CatalogClient,
  options: { grantDefaultsTo?: string[] } = {},
): Promise<CatalogSyncResult> {
  const existing = await prisma.permission.findMany({
    select: { id: true, code: true, description: true },
  });
  const byCode = new Map(existing.map((item) => [item.code, item]));
  const created: string[] = [];
  const updated: string[] = [];

  for (const entry of PERMISSION_CATALOG) {
    const current = byCode.get(entry.code);
    if (!current) {
      const permission = await prisma.permission.create({
        data: { code: entry.code, description: entry.description },
        select: { id: true, code: true, description: true },
      });
      byCode.set(entry.code, permission);
      created.push(entry.code);
    } else if (current.description !== entry.description) {
      await prisma.permission.update({
        where: { id: current.id },
        data: { description: entry.description },
      });
      updated.push(entry.code);
    }
  }

  const roles = await prisma.role.findMany({
    select: {
      id: true,
      code: true,
      permissions: { select: { permission: { select: { code: true } } } },
    },
  });
  const grants: { roleId: string; permissionId: string }[] = [];
  const grantDefaults = new Set(options.grantDefaultsTo ?? []);

  for (const role of roles) {
    const held = new Set(role.permissions.map((item) => item.permission.code));
    const wanted = new Set<string>();
    if (role.code === 'ADMIN') {
      PERMISSION_CODES.forEach((code) => wanted.add(code));
    }
    if (grantDefaults.has(role.code)) {
      defaultPermissionsFor(role.code).forEach((code) => wanted.add(code));
    }
    for (const code of created) {
      const entry = PERMISSION_CATALOG.find((item) => item.code === code)!;
      if (entry.migrateFrom.some((source) => held.has(source))) {
        wanted.add(code);
      }
      if (defaultPermissionsFor(role.code).includes(code)) wanted.add(code);
    }
    for (const code of wanted) {
      const permission = byCode.get(code);
      if (permission && !held.has(code)) {
        grants.push({ roleId: role.id, permissionId: permission.id });
      }
    }
  }

  for (const grant of grants) {
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: grant },
      update: {},
      create: grant,
    });
  }
  return { created, updated };
}
