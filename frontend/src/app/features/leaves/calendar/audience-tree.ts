import { EventAudiences } from '../../../core/leaves/leave-planning-api.service';

/**
 * Niveau d'un nœud ; GROUP : regroupement d'affichage, comme dans l'organigramme (« Employés sans
 * équipe », « Employés sans département », « Employés non affectés », « Sans affectation ») :
 * le cocher choisit chacune de ses personnes.
 */
export type AudienceKind = 'COMPANY' | 'BRANCH' | 'DEPARTMENT' | 'TEAM' | 'EMPLOYEE' | 'GROUP';

export interface AudienceNode {
  id: string;
  kind: AudienceKind;
  name: string;
  detail: string | null;
  children: AudienceNode[];
  /** Nombre d'employés sous ce nœud (lui-même pour un employé). */
  people: number;
  /** Explication d'un groupe (« Rattachés directement au département … »). */
  caption?: string;
}

/** checked : choisi ; covered : inclus par un parent choisi ; partial : un descendant est choisi. */
export type NodeState = 'checked' | 'covered' | 'partial' | 'none';

export const AUDIENCE_KIND_LABELS: Record<AudienceKind, string> = {
  COMPANY: 'Entreprise',
  BRANCH: 'Branche',
  DEPARTMENT: 'Département',
  TEAM: 'Équipe',
  EMPLOYEE: 'Personne',
  GROUP: 'Groupe',
};

export const UNASSIGNED_ID = '__unassigned__';

/**
 * Arbre de l'organisation : entreprises > branches > départements > équipes > employés. Une
 * branche ou un département sans parent connu est à la racine ; un département sans branche est
 * rangé sous son entreprise ; un employé est rangé au niveau le plus fin connu (équipe, sinon
 * département, sinon branche, sinon entreprise, sinon « Sans affectation »).
 */
export function buildAudienceTree(lists: EventAudiences): AudienceNode[] {
  const companies = lists.companies ?? [];
  const companyIds = new Set(companies.map((item) => item.id));
  const inCompany = (companyId: string | null | undefined): companyId is string =>
    !!companyId && companyIds.has(companyId);
  const branchIds = new Set(lists.branches.map((item) => item.id));
  const departmentIds = new Set(lists.departments.map((item) => item.id));
  const teamIds = new Set(lists.teams.map((item) => item.id));

  const byTeam = new Map<string, AudienceNode[]>();
  const byDepartment = new Map<string, AudienceNode[]>();
  const byBranch = new Map<string, AudienceNode[]>();
  const byCompany = new Map<string, AudienceNode[]>();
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
    else if (inCompany(employee.companyId)) push(byCompany, employee.companyId, node);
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
  /** Employés rattachés directement à un niveau, regroupés comme dans l'organigramme. */
  const direct = (key: string, name: string, caption: string, employees: AudienceNode[] | undefined) =>
    employees?.length ? [{ ...group(`group:${key}`, 'GROUP', name, employees), caption }] : [];

  const departmentNode = (department: EventAudiences['departments'][number]) =>
    group(department.id, 'DEPARTMENT', department.name, [
      ...direct(
        `department-${department.id}`,
        'Employés sans équipe',
        `Rattachés directement au département ${department.name}`,
        byDepartment.get(department.id),
      ),
      ...(teamNodes.get(department.id) ?? []),
    ]);

  const branchNode = (branch: EventAudiences['branches'][number]) =>
    group(branch.id, 'BRANCH', branch.name, [
      ...direct(
        `branch-${branch.id}`,
        'Employés sans département',
        `Rattachés directement à la branche ${branch.name}`,
        byBranch.get(branch.id),
      ),
      ...lists.departments.filter((item) => item.branchId === branch.id).map(departmentNode),
    ]);
  const looseDepartments = lists.departments.filter((item) => !item.branchId || !branchIds.has(item.branchId));

  const roots: AudienceNode[] = companies.map((company) =>
    group(company.id, 'COMPANY', company.name, [
      ...direct(
        `company-${company.id}`,
        'Employés non affectés',
        `Rattachés à ${company.name}, sans branche ni département`,
        byCompany.get(company.id),
      ),
      ...lists.branches.filter((item) => item.companyId === company.id).map(branchNode),
      ...looseDepartments.filter((item) => item.companyId === company.id).map(departmentNode),
    ]),
  );
  roots.push(...lists.branches.filter((item) => !inCompany(item.companyId)).map(branchNode));
  roots.push(...looseDepartments.filter((item) => !inCompany(item.companyId)).map(departmentNode));
  if (unassigned.length) {
    roots.push({
      ...group(UNASSIGNED_ID, 'GROUP', 'Sans affectation', unassigned),
      caption: 'Employés rattachés à aucune unité',
    });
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
  // Un groupe n'est jamais choisi lui-même : il est coché quand toutes ses personnes le sont.
  if (node.kind === 'GROUP' && node.children.length && node.children.every((child) => selected.has(child.id))) {
    return 'checked';
  }
  if (descendantIds(node).some((id) => selected.has(id))) return 'partial';
  return 'none';
}

/**
 * Cocher un nœud inclut tout ce qui est dessous : ses descendants déjà cochés sont retirés.
 * Cocher un groupe choisit (ou retire) chacune de ses personnes.
 */
export function toggleNode(node: AudienceNode, selected: string[], ancestors: Map<string, string[]>): string[] {
  const set = new Set(selected);
  const state = nodeState(node, set, ancestors);
  if (state === 'covered') return selected;
  if (node.kind === 'GROUP') {
    const members = node.children.map((child) => child.id);
    if (state === 'checked') return selected.filter((id) => !members.includes(id));
    return [...selected, ...members.filter((id) => !set.has(id))];
  }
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

/** Employés couverts par la sélection (un employé choisi, ou ceux sous un niveau choisi), sans doublon. */
export function employeesUnder(roots: AudienceNode[], selected: string[]): string[] {
  const chosen = new Set(selected);
  const people = new Set<string>();
  const walk = (nodes: AudienceNode[], included: boolean) => {
    for (const node of nodes) {
      const inside = included || chosen.has(node.id);
      if (node.kind === 'EMPLOYEE' && inside) people.add(node.id);
      walk(node.children, inside);
    }
  };
  walk(roots, false);
  return [...people];
}

/** Tous les nœuds, à plat (pour retrouver un nœud par son id). */
export function flatten(roots: AudienceNode[]): AudienceNode[] {
  return roots.flatMap((node) => [node, ...flatten(node.children)]);
}
