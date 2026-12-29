import { BadRequestException } from '@nestjs/common';

/** Champ « Objectif » d'un type de projet : masqué, facultatif ou obligatoire. */
export const OBJECTIVE_MODES = ['HIDDEN', 'OPTIONAL', 'REQUIRED'] as const;
export type ObjectiveMode = (typeof OBJECTIVE_MODES)[number];
/** Nature de l'objectif : texte libre, KPI / résultat clé, livrable. */
export const OBJECTIVE_KINDS = ['TEXT', 'KPI', 'DELIVERABLE'] as const;
export type ObjectiveKind = (typeof OBJECTIVE_KINDS)[number];

/** Tous les membres du projet (dans « Qui assigne les tâches »). */
export const ALL_MEMBERS = 'MEMBER';
/** Clé d'un type, d'un cadre ou d'un rôle « Qui assigne les tâches ». */
export const KEY_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;
export const MAX_FRAME_COUNT = 50;

export interface ProjectFrame {
  key: string;
  label: string;
  /** >= 1 : cadre obligatoire. */
  min: number;
  /** null : illimité (1..N). */
  max: number | null;
  canEditProject: boolean;
}

export interface ProjectType {
  key: string;
  name: string;
  description: string | null;
  isActive: boolean;
  frames: ProjectFrame[];
  objectiveMode: ObjectiveMode;
  objectiveLabel: string | null;
  objectiveKind: ObjectiveKind;
  objectiveTemplates: string[];
  taskAssignerRoles: string[];
}

/** Type tel qu'enregistré ou envoyé : valeurs libres, contrôlées par normalizeType / cleanProjectTypes. */
export type ProjectTypeInput = Omit<
  Partial<ProjectType>,
  'objectiveMode' | 'objectiveKind' | 'frames'
> & {
  objectiveMode?: string | null;
  objectiveKind?: string | null;
  frames?: Partial<ProjectFrame>[] | null;
};

/** Cadres des projets créés avant les types : Scrum Master et Product Owner (clés = anciens rôles). */
export const SCRUM_MASTER = 'SCRUM_MASTER';
export const PRODUCT_OWNER = 'PRODUCT_OWNER';
export const LEGACY_FRAME_LABELS: Record<string, string> = {
  [SCRUM_MASTER]: 'Scrum Master',
  [PRODUCT_OWNER]: 'Product Owner',
};
export const LEGACY_EDITOR_FRAMES = [SCRUM_MASTER, PRODUCT_OWNER];
/** Type des projets créés avant les types de projets. */
export const LEGACY_TYPE_KEY = 'SCRUM';

const frame = (
  key: string,
  label: string,
  min: number,
  max: number | null,
  canEditProject = false,
): ProjectFrame => ({ key, label, min, max, canEditProject });

/**
 * Types proposés tant qu'aucun n'est configuré. Le type Agile / Scrum reprend l'ancienne règle
 * (nombre maximal de SM et de PO, facultatifs) : les projets existants restent valides.
 */
export function defaultProjectTypes(
  maxScrumMasters = 1,
  maxProductOwners = 1,
): ProjectType[] {
  const base = {
    description: null,
    isActive: true,
    objectiveLabel: null,
    objectiveTemplates: [],
  };
  return [
    {
      ...base,
      key: LEGACY_TYPE_KEY,
      name: 'Agile / Scrum',
      description: 'Sprints courts, backlog porté par le Product Owner.',
      frames: [
        frame(SCRUM_MASTER, 'Scrum Master', 0, maxScrumMasters, true),
        frame(PRODUCT_OWNER, 'Product Owner', 0, maxProductOwners, true),
      ],
      objectiveMode: 'OPTIONAL',
      objectiveLabel: 'Objectif produit',
      objectiveKind: 'TEXT',
      taskAssignerRoles: [SCRUM_MASTER, PRODUCT_OWNER],
    },
    {
      ...base,
      key: 'V_CYCLE',
      name: 'Cycle en V',
      description:
        'Phases séquentielles : spécification, réalisation, recette.',
      frames: [
        frame('PROJECT_MANAGER', 'Chef de projet', 1, 1, true),
        frame('TECH_LEAD', 'Référent technique', 0, 1),
      ],
      objectiveMode: 'REQUIRED',
      objectiveLabel: 'Livrable attendu',
      objectiveKind: 'DELIVERABLE',
      taskAssignerRoles: ['PROJECT_MANAGER'],
    },
    {
      ...base,
      key: 'EVENT',
      name: 'Événementiel',
      description: 'Organisation d’un événement à date fixe.',
      frames: [
        frame('PROJECT_MANAGER', 'Chef de projet', 1, 1, true),
        frame('SPONSOR', 'Sponsor', 0, 1),
      ],
      objectiveMode: 'OPTIONAL',
      objectiveLabel: 'Résultat attendu',
      objectiveKind: 'KPI',
      taskAssignerRoles: ['PROJECT_MANAGER'],
    },
    {
      ...base,
      key: 'AUDIT',
      name: 'Audit',
      description: 'Mission d’audit menée par un responsable et ses auditeurs.',
      frames: [
        frame('AUDIT_LEAD', 'Responsable d’audit', 1, 1, true),
        frame('AUDITOR', 'Auditeur', 0, null),
      ],
      objectiveMode: 'REQUIRED',
      objectiveLabel: 'Périmètre et objectif de l’audit',
      objectiveKind: 'TEXT',
      taskAssignerRoles: ['AUDIT_LEAD'],
    },
  ];
}

const text = (value: unknown): string =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';

const oneOf = <T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T =>
  (allowed as readonly string[]).includes(value as string)
    ? (value as T)
    : fallback;

/** Valeur enregistrée → type utilisable (champs absents des anciens enregistrements complétés). */
export function normalizeType(stored: ProjectTypeInput): ProjectType {
  const frames = (stored.frames ?? []).map((item) => ({
    key: item.key ?? '',
    label: item.label ?? '',
    min: Math.max(0, item.min ?? 0),
    max: item.max ?? null,
    canEditProject: !!item.canEditProject,
  }));
  const keys = new Set(frames.map((item) => item.key));
  const assigners = (stored.taskAssignerRoles ?? []).filter(
    (role) => role === ALL_MEMBERS || keys.has(role),
  );
  return {
    key: stored.key ?? '',
    name: stored.name ?? '',
    description: stored.description ?? null,
    isActive: stored.isActive ?? true,
    frames,
    objectiveMode: oneOf(stored.objectiveMode, OBJECTIVE_MODES, 'OPTIONAL'),
    objectiveLabel: stored.objectiveLabel ?? null,
    objectiveKind: oneOf(stored.objectiveKind, OBJECTIVE_KINDS, 'TEXT'),
    objectiveTemplates: stored.objectiveTemplates ?? [],
    taskAssignerRoles: assigners.length ? assigners : defaultAssigners(frames),
  };
}

/** Sans choix : les cadres qui modifient le projet, sinon tous les membres. */
export function defaultAssigners(frames: ProjectFrame[]): string[] {
  const editors = frames
    .filter((item) => item.canEditProject)
    .map((item) => item.key);
  return editors.length ? editors : [ALL_MEMBERS];
}

/**
 * Types envoyés par Configuration › Projets : nettoyés et contrôlés (clés et noms uniques,
 * bornes cohérentes, au moins un type actif, « Qui assigne les tâches » parmi les cadres).
 */
export function cleanProjectTypes(input: ProjectTypeInput[]): ProjectType[] {
  if (!input.length) {
    throw new BadRequestException('Gardez au moins un type de projet.');
  }
  const typeKeys = new Set<string>();
  const typeNames = new Set<string>();
  const types = input.map((raw) => {
    const name = text(raw.name);
    if (name.length < 2) {
      throw new BadRequestException(
        'Chaque type de projet doit avoir un nom (2 caractères minimum).',
      );
    }
    const key = text(raw.key);
    if (!KEY_PATTERN.test(key) || typeKeys.has(key)) {
      throw new BadRequestException(`Type « ${name} » : identifiant invalide.`);
    }
    if (typeNames.has(name.toLocaleLowerCase('fr'))) {
      throw new BadRequestException(
        `Deux types de projets s’appellent « ${name} ».`,
      );
    }
    typeKeys.add(key);
    typeNames.add(name.toLocaleLowerCase('fr'));

    const frameKeys = new Set<string>();
    const frameLabels = new Set<string>();
    const frames = (raw.frames ?? []).map((item) => {
      const label = text(item.label);
      if (label.length < 2) {
        throw new BadRequestException(
          `Type « ${name} » : chaque dénomination de cadre doit avoir un libellé.`,
        );
      }
      const frameKey = text(item.key);
      if (!KEY_PATTERN.test(frameKey) || frameKeys.has(frameKey)) {
        throw new BadRequestException(
          `Type « ${name} » : identifiant invalide pour « ${label} ».`,
        );
      }
      if (frameLabels.has(label.toLocaleLowerCase('fr'))) {
        throw new BadRequestException(
          `Type « ${name} » : la dénomination « ${label} » est en double.`,
        );
      }
      frameKeys.add(frameKey);
      frameLabels.add(label.toLocaleLowerCase('fr'));
      const min = Math.round(Number(item.min ?? 0));
      const max =
        item.max === null || item.max === undefined
          ? null
          : Math.round(Number(item.max));
      if (!Number.isFinite(min) || min < 0 || min > MAX_FRAME_COUNT) {
        throw new BadRequestException(
          `« ${label} » : le minimum doit être entre 0 et ${MAX_FRAME_COUNT}.`,
        );
      }
      if (
        max !== null &&
        (!Number.isFinite(max) || max < 1 || max > MAX_FRAME_COUNT || max < min)
      ) {
        throw new BadRequestException(
          `« ${label} » : le maximum doit être au moins 1 et au moins égal au minimum.`,
        );
      }
      return {
        key: frameKey,
        label,
        min,
        max,
        canEditProject: !!item.canEditProject,
      };
    });

    const assigners = [...new Set(raw.taskAssignerRoles ?? [])];
    const unknown = assigners.filter(
      (role) => role !== ALL_MEMBERS && !frameKeys.has(role),
    );
    if (unknown.length) {
      throw new BadRequestException(
        `Type « ${name} » : « Qui assigne les tâches » doit citer ses cadres ou tous les membres.`,
      );
    }
    const templates = [
      ...new Set((raw.objectiveTemplates ?? []).map(text).filter(Boolean)),
    ];
    return {
      key,
      name,
      description: text(raw.description) || null,
      isActive: raw.isActive !== false,
      frames,
      objectiveMode: oneOf(raw.objectiveMode, OBJECTIVE_MODES, 'OPTIONAL'),
      objectiveLabel: text(raw.objectiveLabel) || null,
      objectiveKind: oneOf(raw.objectiveKind, OBJECTIVE_KINDS, 'TEXT'),
      objectiveTemplates: templates,
      taskAssignerRoles: assigners.length
        ? assigners
        : defaultAssigners(frames),
    };
  });
  if (!types.some((type) => type.isActive)) {
    throw new BadRequestException('Gardez au moins un type de projet actif.');
  }
  return types;
}

/** Bornes lisibles d'un cadre : « 1 », « 0..1 », « 1..N ». */
export function frameBounds(item: Pick<ProjectFrame, 'min' | 'max'>): string {
  if (item.max === item.min) return String(item.min);
  return `${item.min}..${item.max ?? 'N'}`;
}
