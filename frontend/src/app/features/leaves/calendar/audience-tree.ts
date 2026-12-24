import { EventAudiences } from '../../../core/leaves/leave-planning-api.service';

/** Niveau d'un nœud ; GROUP : regroupement d'affichage (« Sans affectation »), non sélectionnable. */
export type AudienceKind = 'BRANCH' | 'DEPARTMENT' | 'TEAM' | 'EMPLOYEE' | 'GROUP';

export interface AudienceNode {
  id: string;
  kind: AudienceKind;
  name: string;
  detail: string | null;
  children: AudienceNode[];
  /** Nombre d'employés sous ce nœud (lui-même pour un employé). */
  people: number;
}

/** checked : choisi ; covered : inclus par un parent choisi ; partial : un descendant est choisi. */
export type NodeState = 'checked' | 'covered' | 'partial' | 'none';

export const AUDIENCE_KIND_LABELS: Record<AudienceKind, string> = {
  BRANCH: 'Branche',
  DEPARTMENT: 'Département',
  TEAM: 'Équipe',
  EMPLOYEE: 'Personne',
  GROUP: 'Groupe',
};

export const UNASSIGNED_ID = '__unassigned__';

/**
 * Arbre de l'organisation : branches > départements > équipes > employés. Un département sans
 * branche est à la racine ; un employé est rangé au niveau le plus fin connu (équipe, sinon
 * département, sinon branche, sinon « Sans affectation »).
 */
export function buildAudienceTree(lists: EventAudiences): AudienceNode[] {
  const branchIds = new Set(lists.branches.map((item) => item.id));
  const departmentIds = new Set(lists.departments.map((item) => item.id));
  const teamIds = new Set(lists.teams.map((item) => item.id));

  const byTeam = new Map<string, AudienceNode[]>();
  const byDepartment = new Map<string, AudienceNode[]>();
  const byBranch = new Map<string, AudienceNode[]>();
  const unassigned: AudienceNode[] = [];
  const push = (map: Map<string, AudienceNode[]>, key: string, node: AudienceNode) =>
    map.set(key, [...(map.get(key) ?? []), node]);

  for (const employee of lists.employees) {
    const node: AudienceNode = {
      id: employee.id,
      kind: 'EMPLOYEE',
      name: employee.name,
      detail: employee.employeeNumber,
      children: [],
      people: 1,
    };
    if (employee.teamId && teamIds.has(employee.teamId)) push(byTeam, employee.teamId, node);
    else if (employee.departmentId && departmentIds.has(employee.departmentId))
      push(byDepartment, employee.departmentId, node);
    else if (employee.branchId && branchIds.has(employee.branchId)) push(byBranch, employee.branchId, node);
    else unassigned.push(node);
  }

  const group = (id: string, kind: AudienceKind, name: string, children: AudienceNode[]): AudienceNode => ({
    id,
    kind,
    name,
    detail: null,
    children,
    people: children.reduce((sum, child) => sum + child.people, 0),
  });

  const teamNodes = new Map<string, AudienceNode[]>();
  for (const team of lists.teams) {
    teamNodes.set(team.departmentId, [
      ...(teamNodes.get(team.departmentId) ?? []),
      group(team.id, 'TEAM', team.name, byTeam.get(team.id) ?? []),
    ]);
  }
  const departmentNode = (department: EventAudiences['departments'][number]) =>
    group(department.id, 'DEPARTMENT', department.name, [
      ...(teamNodes.get(department.id) ?? []),
      ...(byDepartment.get(department.id) ?? []),
    ]);

  const roots: AudienceNode[] = lists.branches.map((branch) =>
    group(branch.id, 'BRANCH', branch.name, [
      ...lists.departments.filter((item) => item.branchId === branch.id).map(departmentNode),
      ...(byBranch.get(branch.id) ?? []),
    ]),
  );
  roots.push(
    ...lists.departments
      .filter((item) => !item.branchId || !branchIds.has(item.branchId))
      .map(departmentNode),
  );
  if (unassigned.length) {
    roots.push(group(UNASSIGNED_ID, 'GROUP', 'Sans affectation', unassigned));
  }
  return roots;
}

/** Parents de chaque nœud (du plus proche au plus lointain). */
export function ancestorsOf(roots: AudienceNode[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  const walk = (nodes: AudienceNode[], parents: string[]) => {
    for (const node of nodes) {
      result.set(node.id, parents);
      walk(node.children, [node.id, ...parents]);
    }
  };
  walk(roots, []);
  return result;
}

export function descendantIds(node: AudienceNode): string[] {
  return node.children.flatMap((child) => [child.id, ...descendantIds(child)]);
}

export function nodeState(node: AudienceNode, selected: Set<string>, ancestors: Map<string, string[]>): NodeState {
  if (selected.has(node.id)) return 'checked';
  if ((ancestors.get(node.id) ?? []).some((id) => selected.has(id))) return 'covered';
  if (descendantIds(node).some((id) => selected.has(id))) return 'partial';
  return 'none';
}

/** Cocher un nœud inclut tout ce qui est dessous : ses descendants déjà cochés sont retirés. */
export function toggleNode(node: AudienceNode, selected: string[], ancestors: Map<string, string[]>): string[] {
  const set = new Set(selected);
  if (node.kind === 'GROUP' || nodeState(node, set, ancestors) === 'covered') return selected;
  if (set.has(node.id)) return selected.filter((id) => id !== node.id);
  const below = new Set(descendantIds(node));
  return [...selected.filter((id) => !below.has(id)), node.id];
}

/** Employés concernés par la sélection (sans doublon). */
export function coveredPeople(roots: AudienceNode[], selected: Set<string>): number {
  const people = new Set<string>();
  const walk = (nodes: AudienceNode[], included: boolean) => {
    for (const node of nodes) {
      const inside = included || selected.has(node.id);
      if (node.kind === 'EMPLOYEE' && inside) people.add(node.id);
      walk(node.children, inside);
    }
  };
  walk(roots, false);
  return people.size;
}

/** Tous les nœuds, à plat (pour retrouver un nœud par son id). */
export function flatten(roots: AudienceNode[]): AudienceNode[] {
  return roots.flatMap((node) => [node, ...flatten(node.children)]);
}
