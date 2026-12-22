import { PermissionSummary } from '../../core/roles/roles-api.service';

export interface PermissionGroup {
  key: string;
  label: string;
  permissions: PermissionSummary[];
}

const CATEGORY_LABELS: Record<string, string> = {
  accounting: 'Comptabilité',
  certificate: 'Attestations',
  certificates: 'Attestations',
  config: 'Configuration',
  project: 'Projets',
  training: 'Formation',
  employee: 'Employés',
  employees: 'Employés',
  leave: 'Congés',
  leaves: 'Congés',
  legal: 'Juridique',
  notification: 'Notifications',
  organization: 'Organisation',
  payroll: 'Paie',
  role: 'Rôles',
  roles: 'Rôles',
  user: 'Utilisateurs',
  users: 'Utilisateurs',
};

export function permissionCategoryLabel(key: string): string {
  return CATEGORY_LABELS[key.toLocaleLowerCase()] ?? key.replace(/[_-]+/g, ' ');
}

/** Regroupe les permissions par module (leave.*, payroll.*...), filtrées par la recherche. */
export function groupPermissions(
  permissions: PermissionSummary[],
  search = '',
): PermissionGroup[] {
  const query = search.trim().toLocaleLowerCase();
  const groups = new Map<string, PermissionSummary[]>();

  for (const permission of permissions) {
    const searchableText = `${permission.code} ${permission.description ?? ''}`.toLocaleLowerCase();
    if (query && !searchableText.includes(query)) continue;

    const key = permission.code.split('.')[0] || 'other';
    const group = groups.get(key) ?? [];
    group.push(permission);
    groups.set(key, group);
  }

  return [...groups.entries()]
    .sort(([first], [second]) => first.localeCompare(second))
    .map(([key, items]) => ({
      key,
      label: permissionCategoryLabel(key),
      permissions: [...items].sort((first, second) => first.code.localeCompare(second.code)),
    }));
}
