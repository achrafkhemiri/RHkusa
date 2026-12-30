import { JobSheet, rankActiveSheets, suggestionReasons } from './job-sheets-api.service';

function sheet(overrides: Partial<JobSheet>): JobSheet {
  return {
    id: 'id',
    code: 'FCH-001',
    title: 'Fiche',
    status: 'ACTIVE',
    version: 1,
    allowDownload: true,
    updatedAt: '2026-12-01T00:00:00.000Z',
    createdAt: '2026-12-01T00:00:00.000Z',
    category: { id: 'cat', name: 'Fiche de poste' },
    categoryId: 'cat',
    roleIds: [],
    departmentIds: [],
    qualificationIds: [],
    ...overrides,
  };
}

describe('suggestions de fiches', () => {
  const target = { roleId: 'dev', departmentId: 'it', qualificationIds: ['front'] };

  it('donne les raisons : poste, département, fonction', () => {
    expect(
      suggestionReasons(sheet({ roleIds: ['dev'], qualificationIds: ['front', 'back'] }), target),
    ).toEqual(['poste', 'fonction']);
    expect(suggestionReasons(sheet({ departmentIds: ['it'] }), target)).toEqual(['département']);
    expect(suggestionReasons(sheet({ roleIds: ['rh'] }), target)).toEqual([]);
  });

  it('ne propose que les fiches actives, les plus pertinentes d’abord', () => {
    const ranked = rankActiveSheets(
      [
        sheet({ id: 'a', title: 'Zèle' }),
        sheet({ id: 'b', title: 'Brouillon', status: 'DRAFT', roleIds: ['dev'] }),
        sheet({ id: 'c', title: 'Règles', departmentIds: ['it'] }),
        sheet({ id: 'd', title: 'Poste', roleIds: ['dev'], departmentIds: ['it'] }),
        sheet({ id: 'e', title: 'Archivée', status: 'ARCHIVED' }),
      ],
      target,
    );
    expect(ranked.map((item) => item.id)).toEqual(['d', 'c', 'a']);
  });
});
