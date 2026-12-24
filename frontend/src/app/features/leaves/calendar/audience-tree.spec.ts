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
    expect(node('d1').children.map((item) => item.id)).toEqual(['t1', 'e2']);
    expect(node('t1').children.map((item) => item.id)).toEqual(['e1']);
    expect(node('b1').people).toBe(2);
    expect(node(UNASSIGNED_ID).children.map((item) => item.id)).toEqual(['e4']);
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
    expect(toggleNode(node(UNASSIGNED_ID), [], ancestors)).toEqual([]);
  });
});
