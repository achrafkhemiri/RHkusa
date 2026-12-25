/** Périmètre des données d'un rôle, du plus étroit au plus large (contrôle d'accès par l'organigramme). */
export type DataScope = 'OWN' | 'TEAM' | 'DEPARTMENT' | 'BRANCH' | 'COMPANY' | 'ALL';

export interface DataScopeOption {
  value: DataScope;
  label: string;
  description: string;
}

export const DATA_SCOPES: readonly DataScopeOption[] = [
  {
    value: 'OWN',
    label: 'Ses propres données',
    description: 'Uniquement ses propres données, comme le libre-service.',
  },
  {
    value: 'TEAM',
    label: 'Son équipe',
    description: 'Les membres de son équipe (ou des équipes qu’il dirige).',
  },
  {
    value: 'DEPARTMENT',
    label: 'Son département',
    description: 'Son département et toutes ses équipes.',
  },
  {
    value: 'BRANCH',
    label: 'Sa branche',
    description: 'Tous les départements et équipes de sa branche.',
  },
  {
    value: 'COMPANY',
    label: 'Son entreprise',
    description: 'Tous les employés de son entreprise.',
  },
  {
    value: 'ALL',
    label: 'Toute l’organisation',
    description: 'Toutes les entreprises, sans restriction.',
  },
];

export function scopeLabel(scope: DataScope | null | undefined): string {
  return (
    DATA_SCOPES.find((option) => option.value === (scope ?? 'ALL'))?.label ?? 'Toute l’organisation'
  );
}

export function scopeDescription(scope: DataScope | null | undefined): string {
  return DATA_SCOPES.find((option) => option.value === (scope ?? 'ALL'))?.description ?? '';
}

/** Unité de l'organigramme visée par un accès supplémentaire. */
export type AccessUnitType = 'COMPANY' | 'BRANCH' | 'DEPARTMENT' | 'TEAM';

export const UNIT_TYPE_LABELS: Readonly<Record<AccessUnitType, string>> = {
  COMPANY: 'Entreprise',
  BRANCH: 'Branche',
  DEPARTMENT: 'Département',
  TEAM: 'Équipe',
};

export type AccessGrantLevel = 'READ' | 'MANAGE';

export const GRANT_LEVEL_LABELS: Readonly<Record<AccessGrantLevel, string>> = {
  READ: 'Lecture seule',
  MANAGE: 'Lecture et gestion',
};
