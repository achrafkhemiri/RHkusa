import { EmployeeRecord } from '../../../core/employees/employees-api.service';
import { applyInterims, asInterim } from './interims';

const person = (
  id: string,
  firstName: string,
  interims: EmployeeRecord[] = [],
): EmployeeRecord => ({
  id,
  employeeNumber: `EMP-${id}`,
  firstName,
  lastName: 'Test',
  status: 'ACTIVE',
  interims: interims.map(asInterim),
});

describe('applyInterims — binômes réciproques', () => {
  it('ajoute l’employé chez chaque nouveau binôme et le retire chez les anciens', () => {
    const mona = person('m', 'Mona');
    const driss = person('d', 'Driss', [mona]);
    const list = [person('m', 'Mona', [driss]), person('b', 'Bilal'), person('c', 'Chloé'), driss];

    const next = applyInterims(list, list[0], [asInterim(list[1]), asInterim(list[2])]);
    const byId = (id: string) => next.find((item) => item.id === id)!;

    expect(byId('m').interims!.map((item) => item.firstName)).toEqual(['Bilal', 'Chloé']);
    expect(byId('b').interims!.map((item) => item.firstName)).toEqual(['Mona']);
    expect(byId('c').interims!.map((item) => item.firstName)).toEqual(['Mona']);
    // Driss n'est plus le binôme de Mona : la relation disparaît aussi de son côté.
    expect(byId('d').interims).toEqual([]);
  });

  it('ne touche pas aux collègues sans lien avec l’employé', () => {
    const list = [person('m', 'Mona'), person('z', 'Zoé')];
    const next = applyInterims(list, list[0], []);
    expect(next[1]).toBe(list[1]);
  });
});
