import { EventAudiences } from '../../../core/leaves/leave-planning-api.service';
import {
  ancestorsOf,
  buildAudienceTree,
  coveredPeople,
  flatten,
  nodeState,
  toggleNode,
  UNASSIGNED_ID,
} from './audience-tree';

// Organisation fictive : une branche, un département rattaché, un département libre.
const lists: EventAudiences = {
  branches: [{ id: 'b1', name: 'Siège' }],
  departments: [
    { id: 'd1', name: 'Informatique', branchId: 'b1' },
    { id: 'd2', name: 'Ventes', branchId: null },
  ],
  teams: [{ id: 't1', name: 'Équipe web', departmentId: 'd1' }],
  employees: [
    { id: 'e1', employeeNumber: 'E-1', name: 'Ali Demo', group: null, branchId: 'b1', departmentId: 'd1', teamId: 't1' },
    { id: 'e2', employeeNumber: 'E-2', name: 'Bea Demo', group: null, branchId: 'b1', departmentId: 'd1', teamId: null },
    { id: 'e3', employeeNumber: 'E-3', name: 'Cyl Demo', group: null, branchId: null, departmentId: 'd2', teamId: null },
    { id: 'e4', employeeNumber: 'E-4', name: 'Dan Demo', group: null, branchId: null, departmentId: null, teamId: null },
  ],
};

describe('audience-tree', () => {
  const roots = buildAudienceTree(lists);
  const ancestors = ancestorsOf(roots);
  const node = (id: string) => flatten(roots).find((item) => item.id === id)!;

  it('range chaque niveau sous son parent, et les employés au niveau le plus fin', () => {
    expect(roots.map((item) => item.id)).toEqual(['b1', 'd2', UNASSIGNED_ID]);
    expect(node('b1').children.map((item) => item.id)).toEqual(['d1']);
    // Comme dans l'organigramme : les employés sans équipe sont regroupés.
    expect(node('d1').children.map((item) => item.id)).toEqual(['group:department-d1', 't1']);
    expect(node('group:department-d1').name).toBe('Employés sans équipe');
    expect(node('group:department-d1').children.map((item) => item.id)).toEqual(['e2']);
    expect(node('t1').children.map((item) => item.id)).toEqual(['e1']);
    expect(node('b1').people).toBe(2);
    expect(node(UNASSIGNED_ID).children.map((item) => item.id)).toEqual(['e4']);
  });

  it('place les entreprises en tête, avec leurs branches, départements libres et employés', () => {
    const withCompanies: EventAudiences = {
      companies: [
        { id: 'c1', name: 'Société A' },
        { id: 'c2', name: 'Société B' },
      ],
      branches: [
        { id: 'b1', name: 'Siège', companyId: 'c1' },
        { id: 'b2', name: 'Agence sans société', companyId: 'hors-liste' },
      ],
      departments: [
        { id: 'd1', name: 'Informatique', branchId: 'b1', companyId: 'c1' },
        { id: 'd2', name: 'Ventes', branchId: null, companyId: 'c2' },
        { id: 'd3', name: 'Achats', branchId: null, companyId: null },
      ],
      teams: [],
      employees: [
        { id: 'e1', employeeNumber: 'E-1', name: 'Ali Demo', group: null, companyId: 'c1', branchId: null, departmentId: null, teamId: null },
        { id: 'e2', employeeNumber: 'E-2', name: 'Bea Demo', group: null, companyId: 'c2', branchId: null, departmentId: 'd2', teamId: null },
      ],
    };
    const tree = buildAudienceTree(withCompanies);
    const find = (id: string) => flatten(tree).find((item) => item.id === id)!;
    expect(tree.map((item) => item.id)).toEqual(['c1', 'c2', 'b2', 'd3']);
    expect(find('c1').kind).toBe('COMPANY');
    expect(find('c1').children.map((item) => item.id)).toEqual(['group:company-c1', 'b1']);
    expect(find('group:company-c1').name).toBe('Employés non affectés');
    expect(find('c2').children.map((item) => item.id)).toEqual(['d2']);
    expect(find('d2').children.map((item) => item.id)).toEqual(['group:department-d2']);
    expect(find('c2').people).toBe(1);

    const parents = ancestorsOf(tree);
    const selected = toggleNode(find('c1'), ['d1'], parents);
    expect(selected).toEqual(['c1']);
    expect(nodeState(find('d1'), new Set(selected), parents)).toBe('covered');
  });

  it('cocher un niveau inclut tout le dessous et retire les choix devenus inutiles', () => {
    let selected = toggleNode(node('e1'), [], ancestors);
    expect(nodeState(node('d1'), new Set(selected), ancestors)).toBe('partial');

    selected = toggleNode(node('d1'), selected, ancestors);
    expect(selected).toEqual(['d1']);
    expect(nodeState(node('e1'), new Set(selected), ancestors)).toBe('covered');
    // Un élément inclus par son parent ne se coche pas à part.
    expect(toggleNode(node('e2'), selected, ancestors)).toEqual(['d1']);
  });

  it('mêle des groupes différents et compte les personnes concernées sans doublon', () => {
    const selected = new Set(['d1', 'e3', 't1']);
    expect(coveredPeople(roots, selected)).toBe(3);
  });

  it('cocher un groupe choisit chacune de ses personnes, et le décocher les retire', () => {
    const group = node('group:department-d1');
    let selected = toggleNode(group, ['e3'], ancestors);
    expect(selected).toEqual(['e3', 'e2']);
    expect(nodeState(group, new Set(selected), ancestors)).toBe('checked');
    expect(nodeState(node('d1'), new Set(selected), ancestors)).toBe('partial');
    selected = toggleNode(group, selected, ancestors);
    expect(selected).toEqual(['e3']);
    expect(toggleNode(node(UNASSIGNED_ID), [], ancestors)).toEqual(['e4']);
    // Inclus par son département : le groupe ne se coche pas à part.
    expect(toggleNode(group, ['d1'], ancestors)).toEqual(['d1']);
  });
});
