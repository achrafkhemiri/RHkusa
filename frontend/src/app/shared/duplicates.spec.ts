import { findDuplicate, sameName } from './duplicates';

describe('duplicates', () => {
  it('ignore la casse, les accents et les espaces comme le serveur', () => {
    expect(sameName('  Ressources   Humaines ', 'ressources humaines')).toBeTrue();
    expect(sameName('Équipe Paie', 'equipe paie')).toBeTrue();
    expect(sameName('Finance', 'Finances')).toBeFalse();
  });

  it('trouve un doublon sans compter l’élément en cours de modification', () => {
    const items = [
      { id: 'a', name: 'Finance' },
      { id: 'b', name: 'Paie' },
    ];
    expect(findDuplicate(items, 'finance', (item) => item.name)?.id).toBe('a');
    expect(findDuplicate(items, 'Finance', (item) => item.name, 'a')).toBeUndefined();
    expect(findDuplicate(items, '   ', (item) => item.name)).toBeUndefined();
  });
});
