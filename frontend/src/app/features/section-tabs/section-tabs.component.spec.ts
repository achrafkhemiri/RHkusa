import { SectionTab, tabLabel, visibleTabs } from './section-tabs.component';

const tabs: SectionTab[] = [
  { label: "Vue d'ensemble", path: 'overview', permission: 'training.manage' },
  { label: 'Cours', path: 'courses', permission: 'training.manage' },
  { label: 'Catalogue', path: 'catalog', permission: 'training.read', hideWhen: 'training.manage' },
  {
    label: 'Inscriptions',
    path: 'enrollments',
    permission: 'training.read',
    altLabel: { unless: 'training.manage', label: 'Mes inscriptions' },
  },
  { label: 'Historique', path: 'history', permission: 'training.manage' },
];

describe('section tabs', () => {
  it('shows HR the management tabs, without the employee catalog', () => {
    const permissions = ['training.read', 'training.manage'];
    expect(visibleTabs(tabs, permissions).map((tab) => tab.path)).toEqual([
      'overview',
      'courses',
      'enrollments',
      'history',
    ]);
    expect(tabLabel(tabs[3], permissions)).toBe('Inscriptions');
  });

  it('shows an employee the catalog and « Mes inscriptions »', () => {
    const permissions = ['training.read'];
    expect(visibleTabs(tabs, permissions).map((tab) => tab.path)).toEqual(['catalog', 'enrollments']);
    expect(tabLabel(tabs[3], permissions)).toBe('Mes inscriptions');
  });
});
