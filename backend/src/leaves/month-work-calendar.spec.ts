import { MonthWorkCalendar } from './month-work-calendar';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe('MonthWorkCalendar', () => {
  // Janvier 2027 : le 1er est un vendredi.
  const start = day('2027-01-01');
  const end = new Date(Date.UTC(2027, 0, 31, 23, 59, 59, 999));
  const schedules = [
    // Général : du lundi au vendredi.
    {
      id: 'general',
      companyId: null,
      isStandard: true,
      startDate: null,
      endDate: null,
      workingDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
      priority: 0,
    },
    // Kusa : du lundi au samedi.
    {
      id: 'kusa',
      companyId: 'kusa',
      isStandard: true,
      startDate: null,
      endDate: null,
      workingDays: [
        'MONDAY',
        'TUESDAY',
        'WEDNESDAY',
        'THURSDAY',
        'FRIDAY',
        'SATURDAY',
      ],
      priority: 0,
    },
  ];
  const holidays = [
    { date: day('2026-01-01'), isRecurring: true, companyId: null },
    { date: day('2027-01-11'), isRecurring: false, companyId: 'kusa' },
  ];
  const calendar = new MonthWorkCalendar(start, end, schedules, holidays);

  it('hachure les jours de repos de l’horaire, sans les jours fériés', () => {
    const general = calendar.daysOff([{ id: null, name: 'Horaire général' }]);
    expect(general.map((item) => item.date).slice(0, 4)).toEqual([
      '2027-01-02',
      '2027-01-03',
      '2027-01-09',
      '2027-01-10',
    ]);
    expect(general).toHaveLength(10);
    expect(general.every((item) => !item.partial)).toBe(true);
    // Le 1er janvier (férié, vendredi) n'est pas un jour de repos de l'horaire.
    expect(general.some((item) => item.date === '2027-01-01')).toBe(false);
  });

  it('marque comme partiel un repos qui ne concerne qu’une partie des entreprises', () => {
    const days = calendar.daysOff([
      { id: null, name: 'Horaire général' },
      { id: 'kusa', name: 'Kusa' },
    ]);
    expect(days.find((item) => item.date === '2027-01-02')).toEqual({
      date: '2027-01-02',
      partial: true,
      label: 'Jour de repos : Horaire général',
    });
    expect(days.find((item) => item.date === '2027-01-03')).toEqual({
      date: '2027-01-03',
      partial: false,
      label: 'Jour de repos',
    });
  });

  it('retire d’un congé ses jours de repos et ses jours fériés, selon l’entreprise', () => {
    // Du jeudi 31/12/2026 au mardi 12/01/2027 : seuls les jours du mois comptent.
    const leaveStart = day('2026-12-31');
    const leaveEnd = day('2027-01-12');
    expect(calendar.offDays(leaveStart, leaveEnd, null)).toEqual([
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
      '2027-01-09',
      '2027-01-10',
    ]);
    // Kusa travaille le samedi et a son propre jour férié le 11.
    expect(calendar.offDays(leaveStart, leaveEnd, 'kusa')).toEqual([
      '2027-01-01',
      '2027-01-03',
      '2027-01-10',
      '2027-01-11',
    ]);
  });
});
