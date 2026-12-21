import { countWorkingDays, schedulesForCompany } from './working-calendar';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

const standard = {
  id: 'standard',
  isStandard: true,
  startDate: null,
  endDate: null,
  workingDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
  priority: 0,
};

describe('countWorkingDays', () => {
  it('compte du lundi au vendredi sans plan d’horaire', () => {
    // Vendredi 11 → lundi 14 décembre 2026 : vendredi et lundi.
    expect(countWorkingDays(day('2026-12-11'), day('2026-12-14'), [], [])).toBe(
      2,
    );
  });

  it('retire un jour férié annuel, quelle que soit l’année', () => {
    // 14 → 18 décembre 2026 : 5 jours ouvrés, dont le 17 (Fête de la Révolution).
    const revolution = { date: day('2000-12-17'), isRecurring: true };
    expect(
      countWorkingDays(
        day('2026-12-14'),
        day('2026-12-18'),
        [standard],
        [revolution],
      ),
    ).toBe(4);
  });

  it('retire un jour férié à date unique seulement cette année-là', () => {
    const aid = { date: day('2026-03-20'), isRecurring: false };
    expect(
      countWorkingDays(day('2026-03-20'), day('2026-03-20'), [standard], [aid]),
    ).toBe(0);
    expect(
      countWorkingDays(day('2027-03-19'), day('2027-03-19'), [standard], [aid]),
    ).toBe(1);
  });

  it('applique l’horaire spécial le plus prioritaire sur sa période', () => {
    const saturdays = {
      id: 'summer',
      isStandard: false,
      startDate: day('2026-07-01'),
      endDate: day('2026-08-31'),
      workingDays: [...standard.workingDays, 'SATURDAY'],
      priority: 1,
    };
    // Samedi 4 juillet 2026 : travaillé en été, pas le samedi 5 septembre.
    expect(
      countWorkingDays(
        day('2026-07-04'),
        day('2026-07-04'),
        [standard, saturdays],
        [],
      ),
    ).toBe(1);
    expect(
      countWorkingDays(
        day('2026-09-05'),
        day('2026-09-05'),
        [standard, saturdays],
        [],
      ),
    ).toBe(0);
  });
});

describe('schedulesForCompany', () => {
  // Entreprise A : repos le dimanche (travaille du lundi au samedi).
  const companyA = {
    ...standard,
    id: 'company-a',
    companyId: 'A',
    workingDays: [
      'MONDAY',
      'TUESDAY',
      'WEDNESDAY',
      'THURSDAY',
      'FRIDAY',
      'SATURDAY',
    ],
  };
  // Entreprise B : seulement un horaire spécial (repos le mardi en juillet).
  const companyBSummer = {
    ...standard,
    id: 'company-b-summer',
    companyId: 'B',
    isStandard: false,
    startDate: day('2026-07-01'),
    endDate: day('2026-07-31'),
    workingDays: ['MONDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'],
    priority: 1,
  };
  const all = [standard, companyA, companyBSummer];

  it('uses the company own schedule (Sunday off) instead of the general one', () => {
    // Semaine du lundi 5 au dimanche 11 janvier 2026.
    const schedules = schedulesForCompany(all, 'A');
    expect(schedules).toEqual([companyA]);
    expect(
      countWorkingDays(day('2026-01-05'), day('2026-01-11'), schedules, []),
    ).toBe(6);
  });

  it('falls back to the general standard outside a company special schedule', () => {
    const schedules = schedulesForCompany(all, 'B');
    // Juillet : repos le mardi → lundi 6 au dimanche 12 juillet = 5 jours.
    expect(
      countWorkingDays(day('2026-07-06'), day('2026-07-12'), schedules, []),
    ).toBe(5);
    // Janvier : horaire général, lundi → vendredi.
    expect(
      countWorkingDays(day('2026-01-05'), day('2026-01-11'), schedules, []),
    ).toBe(5);
  });

  it('uses general schedules for a company without any or for no company', () => {
    expect(schedulesForCompany(all, 'C')).toEqual([standard]);
    expect(schedulesForCompany(all, null)).toEqual([standard]);
  });
});
