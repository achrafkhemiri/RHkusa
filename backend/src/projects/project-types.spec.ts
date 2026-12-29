import { BadRequestException } from '@nestjs/common';
import {
  cleanProjectTypes,
  defaultProjectTypes,
  frameBounds,
  normalizeType,
} from './project-types';

describe('types de projets', () => {
  const type = (overrides: Record<string, unknown> = {}) => ({
    key: 'EVENT',
    name: 'Événementiel',
    isActive: true,
    frames: [
      {
        key: 'PM',
        label: 'Chef de projet',
        min: 1,
        max: 1,
        canEditProject: true,
      },
      { key: 'SPONSOR', label: 'Sponsor', min: 0, max: null },
    ],
    objectiveMode: 'REQUIRED',
    objectiveKind: 'KPI',
    objectiveTemplates: ['  Satisfaction > 90 %  ', 'Satisfaction > 90 %'],
    taskAssignerRoles: ['PM'],
    ...overrides,
  });

  it('nettoie les types (espaces, modèles en double, illimité)', () => {
    const [cleaned] = cleanProjectTypes([type({ name: '  Événementiel ' })]);
    expect(cleaned.name).toBe('Événementiel');
    expect(cleaned.objectiveTemplates).toEqual(['Satisfaction > 90 %']);
    expect(cleaned.frames[1].max).toBeNull();
    expect(frameBounds(cleaned.frames[0])).toBe('1');
    expect(frameBounds(cleaned.frames[1])).toBe('0..N');
  });

  it('refuse des bornes incohérentes, un doublon ou un assignateur inconnu', () => {
    const bad = [
      type({ frames: [{ key: 'PM', label: 'Chef', min: 2, max: 1 }] }),
      type({
        frames: [
          { key: 'A', label: 'Chef', min: 0, max: 1 },
          { key: 'B', label: 'chef', min: 0, max: 1 },
        ],
        taskAssignerRoles: ['A'],
      }),
      type({ taskAssignerRoles: ['INCONNU'] }),
    ];
    for (const item of bad) {
      expect(() => cleanProjectTypes([item])).toThrow(BadRequestException);
    }
    expect(() => cleanProjectTypes([type(), type({ name: 'Autre' })])).toThrow(
      /identifiant/,
    );
    expect(() => cleanProjectTypes([type({ isActive: false })])).toThrow(
      /actif/,
    );
  });

  it('Agile / Scrum par défaut reprend les anciens maximums de SM et de PO', () => {
    const [scrum] = defaultProjectTypes(3, 2);
    expect(scrum.frames.map((item) => [item.key, item.min, item.max])).toEqual([
      ['SCRUM_MASTER', 0, 3],
      ['PRODUCT_OWNER', 0, 2],
    ]);
  });

  it('complète un type enregistré sans « Qui assigne les tâches » avec ses cadres éditeurs', () => {
    const normalized = normalizeType(type({ taskAssignerRoles: [] }));
    expect(normalized.taskAssignerRoles).toEqual(['PM']);
  });
});
