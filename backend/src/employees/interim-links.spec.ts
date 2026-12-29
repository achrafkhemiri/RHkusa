import { interimPair, partnerIdsOf, withInterims } from './interim-links';

const person = (id: string, firstName: string) => ({
  id,
  employeeNumber: `EMP-${id}`,
  firstName,
  lastName: 'Test',
  status: 'ACTIVE' as const,
});

describe('interim-links', () => {
  it('range la paire dans le même ordre, quel que soit le sens', () => {
    expect(interimPair('b', 'a')).toEqual({
      employeeAId: 'a',
      employeeBId: 'b',
    });
    expect(interimPair('a', 'b')).toEqual({
      employeeAId: 'a',
      employeeBId: 'b',
    });
  });

  it('donne l’autre employé de chaque binôme', () => {
    expect(
      partnerIdsOf('m', [
        { employeeAId: 'a', employeeBId: 'm' },
        { employeeAId: 'm', employeeBId: 'z' },
      ]),
    ).toEqual(['a', 'z']);
  });

  it('réunit les binômes des deux côtés, triés par nom', () => {
    expect(
      withInterims({
        id: 'm',
        interimLinksA: [{ employeeB: person('z', 'Zoé') }],
        interimLinksB: [{ employeeA: person('a', 'Ali') }],
      }),
    ).toEqual({ id: 'm', interims: [person('a', 'Ali'), person('z', 'Zoé')] });
  });
});
