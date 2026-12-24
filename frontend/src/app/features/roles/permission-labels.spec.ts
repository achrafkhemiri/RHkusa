import { PermissionSummary } from '../../core/roles/roles-api.service';
import { accessSummary, buildPermissionCatalog, levelLabel, levelOf, withLevel } from './permission-labels';

const permission = (
  id: string,
  code: string,
  level: 'read' | 'manage' | 'self',
  resource: string,
  module = 'leave',
): PermissionSummary => ({
  id,
  code,
  description: `Description ${code}`,
  module,
  moduleLabel: module === 'leave' ? 'Congés' : 'Libre-service',
  resource,
  resourceLabel: `Ressource ${resource}`,
  resourceHint: null,
  level,
});

const catalog: PermissionSummary[] = [
  permission('p1', 'leave.all.read', 'read', 'leave'),
  permission('p2', 'leave.manage', 'manage', 'leave'),
  permission('p3', 'leave.event.manage', 'manage', 'leave.event'),
  permission('p4', 'leave.read', 'self', 'leave.read', 'self'),
];

describe('permission-labels', () => {
  it('range les permissions par module et ressource, le libre-service à part', () => {
    const view = buildPermissionCatalog(catalog);
    expect(view.modules.length).toBe(1);
    expect(view.modules[0].resources.map((resource) => resource.key)).toEqual(['leave', 'leave.event']);
    expect(view.modules[0].resources[0].read?.id).toBe('p1');
    expect(view.modules[0].resources[0].manage?.id).toBe('p2');
    expect(view.modules[0].resources[1].read).toBeNull();
    expect(view.selfService.map((item) => item.id)).toEqual(['p4']);
  });

  it('calcule et applique un niveau : la gestion enregistre aussi la lecture', () => {
    const [leave, events] = buildPermissionCatalog(catalog).modules[0].resources;
    expect(levelOf(leave, new Set())).toBe('none');
    expect(levelOf(leave, new Set(['p1']))).toBe('read');
    expect(levelOf(leave, new Set(['p2']))).toBe('manage');

    expect([...withLevel(leave, 'manage', new Set(['p4']))].sort()).toEqual(['p1', 'p2', 'p4']);
    expect([...withLevel(leave, 'read', new Set(['p1', 'p2']))]).toEqual(['p1']);
    expect([...withLevel(leave, 'none', new Set(['p1', 'p2', 'p4']))]).toEqual(['p4']);
    expect([...withLevel(events, 'manage', new Set())]).toEqual(['p3']);
  });

  it('libellés et résumé d’un rôle', () => {
    const view = buildPermissionCatalog(catalog);
    const [leave, events] = view.modules[0].resources;
    expect(levelLabel(leave, 'read')).toBe('Lecture seule');
    expect(levelLabel(leave, 'manage')).toBe('Lecture et gestion');
    expect(levelLabel(events, 'manage')).toBe('Autorisé');
    expect(accessSummary(view.modules, new Set(['p1', 'p3']))).toEqual({ manage: 1, read: 1 });
  });

  it('filtre par recherche sur le libellé ou le code', () => {
    expect(buildPermissionCatalog(catalog, 'event').modules[0].resources.map((resource) => resource.key)).toEqual([
      'leave.event',
    ]);
    expect(buildPermissionCatalog(catalog, 'introuvable').modules).toEqual([]);
  });
});
