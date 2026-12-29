import {
  absenceDeductionMillimes,
  daySessions,
  formatDuration,
  halfDays,
  workedMinutesBetween,
} from './absence-time';

const schedule = {
  workingDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
  startTime: '08:00',
  endTime: '12:00',
  hasDoubleSession: true,
  afternoonStartTime: '13:00',
  afternoonEndTime: '17:00',
  dayOverrides: [
    {
      day: 'FRIDAY',
      startTime: '08:00',
      endTime: '13:00',
      hasDoubleSession: false,
    },
  ],
};
// 2027-01-11 : lundi ; 2027-01-15 : vendredi ; 2027-01-16 : samedi.
const monday = new Date('2027-01-11T00:00:00.000Z');
const friday = new Date('2027-01-15T00:00:00.000Z');
const saturday = new Date('2027-01-16T00:00:00.000Z');

describe('absence-time', () => {
  it('retrouve les séances du jour, jour particulier compris', () => {
    expect(daySessions(schedule, monday)).toEqual([
      { start: 480, end: 720 },
      { start: 780, end: 1020 },
    ]);
    expect(daySessions(schedule, friday)).toEqual([{ start: 480, end: 780 }]);
    expect(daySessions(schedule, saturday)).toBeNull();
  });

  it('ne compte pas la pause déjeuner dans le temps manqué', () => {
    const sessions = daySessions(schedule, monday) ?? [];
    // 11 h – 14 h : 1 h le matin + 1 h l'après-midi.
    expect(workedMinutesBetween(sessions, 660, 840)).toBe(120);
    expect(workedMinutesBetween(sessions, 720, 780)).toBe(0);
  });

  it('propose les demi-journées : chaque séance, ou chaque moitié d’une séance unique', () => {
    expect(halfDays(daySessions(schedule, monday) ?? [])).toEqual({
      morning: { start: 480, end: 720 },
      afternoon: { start: 780, end: 1020 },
    });
    expect(halfDays([{ start: 480, end: 960 }])).toEqual({
      morning: { start: 480, end: 720 },
      afternoon: { start: 720, end: 960 },
    });
  });

  it('calcule la retenue au taux horaire de l’horaire de l’employé', () => {
    // Horaire : 4 × 8 h + 5 h = 37 h par semaine → 37 × 52 / 12 h par mois.
    const monthly = (37 * 60 * 52) / 12;
    expect(absenceDeductionMillimes(1_600_000, 60, schedule)).toBe(
      Math.round((1_600_000 * 60) / monthly),
    );
    // Sans horaire : régime général 48 h.
    expect(absenceDeductionMillimes(2_080_000, 120, null)).toBe(20_000);
  });

  it('formate une durée', () => {
    expect(formatDuration(120)).toBe('2 h');
    expect(formatDuration(90)).toBe('1 h 30');
    expect(formatDuration(45)).toBe('45 min');
  });
});
