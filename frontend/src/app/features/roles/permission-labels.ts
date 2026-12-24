import { PermissionSummary } from '../../core/roles/roles-api.service';

/** Niveau d'accès d'un rôle sur une ressource. */
export type AccessLevel = 'none' | 'read' | 'manage';

/** Une ressource réglable : lecture seule et/ou gestion (la gestion inclut la lecture). */
export interface PermissionResource {
  key: string;
  label: string;
  hint: string | null;
  read: PermissionSummary | null;
  manage: PermissionSummary | null;
}

export interface PermissionModule {
  key: string;
  label: string;
  resources: PermissionResource[];
}

export interface PermissionCatalogView {
  modules: PermissionModule[];
  /** Libre-service : accordé automatiquement à tout employé actif, non réglable. */
  selfService: PermissionSummary[];
}

function matches(resource: PermissionResource, moduleLabel: string, query: string): boolean {
  if (!query) return true;
  return [
    moduleLabel,
    resource.label,
    resource.hint ?? '',
    resource.read?.code ?? '',
    resource.read?.description ?? '',
    resource.manage?.code ?? '',
    resource.manage?.description ?? '',
  ]
    .join(' ')
    .toLocaleLowerCase()
    .includes(query);
}

/**
 * Range les permissions (dans l'ordre du catalogue renvoyé par le serveur) par module puis
 * par ressource, filtrées par la recherche. Une permission sans niveau connu est traitée
 * comme une ressource à un seul niveau.
 */
export function buildPermissionCatalog(
  permissions: PermissionSummary[],
  search = '',
): PermissionCatalogView {
  const query = search.trim().toLocaleLowerCase();
  const modules = new Map<string, PermissionModule>();
  const selfService: PermissionSummary[] = [];

  for (const permission of permissions) {
    if (permission.level === 'self') {
      selfService.push(permission);
      continue;
    }
    const moduleKey = permission.module ?? permission.code.split('.')[0] ?? 'other';
    const module = modules.get(moduleKey) ?? {
      key: moduleKey,
      label: permission.moduleLabel ?? moduleKey,
      resources: [],
    };
    modules.set(moduleKey, module);

    const resourceKey = permission.resource ?? permission.code;
    let resource = module.resources.find((item) => item.key === resourceKey);
    if (!resource) {
      resource = {
        key: resourceKey,
        label: permission.resourceLabel ?? permission.description ?? permission.code,
        hint: permission.resourceHint ?? null,
        read: null,
        manage: null,
      };
      module.resources.push(resource);
    }
    if (permission.level === 'read') resource.read = permission;
    else resource.manage = permission;
  }

  return {
    modules: [...modules.values()]
      .map((module) => ({
        ...module,
        resources: module.resources.filter((resource) => matches(resource, module.label, query)),
      }))
      .filter((module) => module.resources.length > 0),
    selfService: selfService.filter(
      (permission) =>
        !query ||
        `${permission.code} ${permission.description ?? ''}`.toLocaleLowerCase().includes(query),
    ),
  };
}

/** Niveau actuel d'une ressource d'après les permissions cochées. */
export function levelOf(resource: PermissionResource, selected: ReadonlySet<string>): AccessLevel {
  if (resource.manage && selected.has(resource.manage.id)) return 'manage';
  if (resource.read && selected.has(resource.read.id)) return 'read';
  return 'none';
}

/** Applique un niveau : « Lecture et gestion » enregistre la lecture et la gestion. */
export function withLevel(
  resource: PermissionResource,
  level: AccessLevel,
  selected: ReadonlySet<string>,
): Set<string> {
  const next = new Set(selected);
  if (resource.read) next.delete(resource.read.id);
  if (resource.manage) next.delete(resource.manage.id);
  if (level !== 'none' && resource.read) next.add(resource.read.id);
  if (level === 'manage' && resource.manage) next.add(resource.manage.id);
  return next;
}

/** Libellé court d'un niveau, pour la consultation. */
export function levelLabel(resource: PermissionResource, level: AccessLevel): string {
  if (level === 'none') return 'Aucun accès';
  if (level === 'read') return 'Lecture seule';
  return resource.read ? 'Lecture et gestion' : 'Autorisé';
}

/** Résumé d'un rôle : nombre de ressources en gestion et en lecture seule. */
export function accessSummary(
  modules: PermissionModule[],
  selected: ReadonlySet<string>,
): { manage: number; read: number } {
  let manage = 0;
  let read = 0;
  for (const resource of modules.flatMap((module) => module.resources)) {
    const level = levelOf(resource, selected);
    if (level === 'manage') manage++;
    else if (level === 'read') read++;
  }
  return { manage, read };
}
