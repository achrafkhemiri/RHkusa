import {
  defaultHandoverTasks,
  resignationSchedule,
  ruleFor,
} from './resignation-rules';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('resignation-rules', () => {
  it('applique les valeurs par défaut selon le type de contrat', () => {
    expect(ruleFor({ label: 'SIVP' })).toEqual({
      noticeDays: 1,
      handoverDays: 0,
      configured: false,
    });
    expect(ruleFor({ label: 'CDI' })).toEqual({
      noticeDays: 30,
      handoverDays: 15,
      configured: false,
    });
    expect(ruleFor({ label: 'Contrat Karama' }).noticeDays).toBe(15);
    expect(ruleFor(null)).toEqual({
      noticeDays: 30,
      handoverDays: 15,
      configured: false,
    });
  });

  it('le réglage de l’entreprise remplace la valeur par défaut', () => {
    expect(
      ruleFor({
        label: 'CDI',
        resignationNoticeDays: 30,
        resignationHandoverDays: 20,
      }),
    ).toEqual({ noticeDays: 30, handoverDays: 20, configured: true });
    // La passation ne dépasse jamais le préavis.
    expect(
      ruleFor({
        label: 'CDD',
        resignationNoticeDays: 5,
        resignationHandoverDays: 10,
      }).handoverDays,
    ).toBe(5);
  });

  it('SIVP : clôture possible dès le lendemain, sans passation', () => {
    expect(
      resignationSchedule(day('2027-01-10'), {
        noticeDays: 1,
        handoverDays: 0,
      }),
    ).toEqual({
      lastWorkingDay: day('2027-01-11'),
      handoverStartDate: null,
      handoverEndDate: null,
    });
  });

  it('CDI : un mois de préavis, la passation sur les derniers jours', () => {
    expect(
      resignationSchedule(day('2027-01-01'), {
        noticeDays: 30,
        handoverDays: 15,
      }),
    ).toEqual({
      lastWorkingDay: day('2027-01-31'),
      handoverStartDate: day('2027-01-16'),
      handoverEndDate: day('2027-01-31'),
    });
    // Dernier jour souhaité plus tard que la fin du préavis : retenu.
    expect(
      resignationSchedule(
        day('2027-01-01'),
        { noticeDays: 30, handoverDays: 15 },
        day('2027-02-15'),
      ).lastWorkingDay,
    ).toEqual(day('2027-02-15'));
  });

  it('propose des tâches de passation', () => {
    expect(defaultHandoverTasks(0)).toHaveLength(2);
    expect(defaultHandoverTasks(15)).toContain('Former le remplaçant');
  });
});
