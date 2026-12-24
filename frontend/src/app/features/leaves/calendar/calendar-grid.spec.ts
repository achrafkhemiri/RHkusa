import { PlanningMonth } from '../../../core/leaves/leave-planning-api.service';
import { buildMonth, formatShortDate, shiftMonth } from './calendar-grid';

// Données fictives : juin 2026 commence un lundi.
function month(overrides: Partial<PlanningMonth> = {}): PlanningMonth {
  return {
    year: 2026,
    month: 6,
    leaves: [],
    events: [],
    projects: [],
    holidays: [],
    ...overrides,
  };
}

const leave = (id: string, name: string, status: 'APPROVED' | 'PENDING', start: string, end: string) => ({
  id,
  status,
  startDate: `${start}T00:00:00.000Z`,
  endDate: `${end}T00:00:00.000Z`,
  requestedDays: 1,
  leaveType: 'Congé annuel',
  employee: { id: `e-${id}`, employeeNumber: id, name, team: 'Équipe A' },
});

describe('buildMonth', () => {
  it('place le 1er du mois sur le bon jour (semaine du lundi) et complète les semaines', () => {
    const june = buildMonth(month());
    expect(june[0].day).toBe(1);
    expect(june.length % 7).toBe(0);

    const july = buildMonth(month({ month: 7 })); // 1er juillet 2026 = mercredi
    expect(july.slice(0, 2).every((cell) => cell.date === null)).toBeTrue();
    expect(july[2].date).toBe('2026-07-01');
    expect(july.find((cell) => cell.date === '2026-07-04')?.weekend).toBeTrue();
  });

  it('colore les congés validés, souhaités, événements, projets et jours fériés', () => {
    const cells = buildMonth(
      month({
        leaves: [leave('a', 'Alice Test', 'APPROVED', '2026-06-02', '2026-06-03'), leave('b', 'Bob Test', 'PENDING', '2026-06-03', '2026-06-03')],
        events: [{ id: 'ev', title: 'Livraison démo', type: 'DELIVERY', startDate: '2026-06-03', endDate: '2026-06-04' }],
        projects: [{ id: 'p', name: 'Projet X', status: 'ACTIVE', startDate: '2026-06-03', endDate: '2026-06-30' }],
        holidays: [{ name: 'Fête fictive', date: '2026-06-03' }],
      }),
    );
    const third = cells.find((cell) => cell.date === '2026-06-03')!;
    expect(third.holiday).toBe('Fête fictive');
    expect(third.items.map((item) => item.kind)).toEqual(['holiday', 'event', 'project-start', 'approved', 'pending']);
    expect(cells.find((cell) => cell.date === '2026-06-30')!.items.map((item) => item.kind)).toEqual(['project-end']);
    expect(cells.find((cell) => cell.date === '2026-06-04')!.items.map((item) => item.kind)).toEqual(['event']);
  });

  it('met la demande examinée en avant, puis la colore comme un congé validé une fois approuvée', () => {
    const options = { focusId: 'f', focusStart: '2026-06-10', focusEnd: '2026-06-11' };
    const pending = buildMonth(month({ leaves: [leave('f', 'Fanny Test', 'PENDING', '2026-06-10', '2026-06-11')] }), options);
    const day = pending.find((cell) => cell.date === '2026-06-10')!;
    expect(day.inFocus).toBeTrue();
    expect(day.items[0]).toEqual(jasmine.objectContaining({ kind: 'focus', highlight: true }));

    const approved = buildMonth(month({ leaves: [leave('f', 'Fanny Test', 'APPROVED', '2026-06-10', '2026-06-11')] }), options);
    expect(approved.find((cell) => cell.date === '2026-06-10')!.items[0]).toEqual(
      jasmine.objectContaining({ kind: 'approved', highlight: true }),
    );
  });

  it('signale en rouge un collègue absent et l’équipe vide, en orange une autre demande en attente', () => {
    const cells = buildMonth(month(), {
      focusId: 'f',
      focusStart: '2026-06-10',
      focusEnd: '2026-06-12',
      days: [
        { date: '2026-06-10', absent: ['Alice Test'], pending: [], present: 1, critical: false },
        { date: '2026-06-11', absent: ['Alice Test', 'Bob Test'], pending: [], present: 0, critical: true },
        { date: '2026-06-12', absent: [], pending: ['Bob Test'], present: 2, critical: false },
      ],
    });
    const at = (date: string) => cells.find((cell) => cell.date === date)!;
    expect(at('2026-06-10').alert).toBe('conflict');
    expect(at('2026-06-10').alertLabel).toContain('1 collègue(s) absent(s)');
    expect(at('2026-06-11').alert).toBe('critical');
    expect(at('2026-06-11').alertLabel).toContain('Équipe vide');
    expect(at('2026-06-12').alert).toBe('pending');
    expect(at('2026-06-13').alert).toBe('none');
  });
});

describe('outils de dates du calendrier', () => {
  it('formate et décale les mois', () => {
    expect(formatShortDate('2026-06-03T00:00:00.000Z')).toBe('03/06/2026');
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
  });
});
