import {
  formatPeriod,
  joinNames,
  interimAssignedNotice,
  interimCancelledNotice,
} from './leave-interim';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('leave-interim', () => {
  it('écrit la période en toutes lettres, sur un ou plusieurs jours', () => {
    expect(formatPeriod(day('2027-01-04'), day('2027-01-04'))).toBe(
      'le lundi 4 janvier 2027',
    );
    expect(formatPeriod(day('2027-01-04'), day('2027-01-08'))).toBe(
      'du lundi 4 janvier 2027 au vendredi 8 janvier 2027',
    );
  });

  it('donne les jours ouvrés à couvrir, du premier au dernier', () => {
    const notice = interimAssignedNotice({
      absentName: 'Ada Lovelace',
      leaveTypeName: 'Congé annuel',
      // Du samedi au samedi : le remplacement va du lundi au vendredi.
      startDate: day('2027-01-02'),
      endDate: day('2027-01-09'),
      workingDates: ['04', '05', '06', '07', '08'].map((d) =>
        day(`2027-01-${d}`),
      ),
    });
    expect(notice.title).toBe('Remplacement à assurer : Ada Lovelace');
    expect(notice.message).toBe(
      'Ada Lovelace sera en congé (Congé annuel) du samedi 2 janvier 2027 au samedi 9 janvier 2027. Vous assurez son remplacement du lundi 4 janvier 2027 au vendredi 8 janvier 2027 (5 jours ouvrés).',
    );
  });

  it('un seul jour, ou aucun jour ouvré à couvrir', () => {
    const one = interimAssignedNotice({
      absentName: 'Ada Lovelace',
      leaveTypeName: 'Récupération',
      startDate: day('2027-01-04'),
      endDate: day('2027-01-04'),
      workingDates: [day('2027-01-04')],
    });
    expect(one.message).toContain(
      'Vous assurez son remplacement le lundi 4 janvier 2027 (1 jour ouvré).',
    );
    const none = interimAssignedNotice({
      absentName: 'Ada Lovelace',
      leaveTypeName: 'Récupération',
      startDate: day('2027-01-02'),
      endDate: day('2027-01-03'),
      workingDates: [],
    });
    expect(none.message).toContain('Aucun jour ouvré n’est à couvrir');
  });

  it('cite les autres binômes qui couvrent le même congé', () => {
    expect(joinNames(['Ali'])).toBe('Ali');
    expect(joinNames(['Ali', 'Bea', 'Chloé'])).toBe('Ali, Bea et Chloé');
    const notice = interimAssignedNotice({
      absentName: 'Ada Lovelace',
      leaveTypeName: 'Congé annuel',
      startDate: day('2027-01-04'),
      endDate: day('2027-01-05'),
      workingDates: [day('2027-01-04'), day('2027-01-05')],
      coInterims: ['Chloé Démo'],
    });
    expect(notice.message).toContain(
      'Vous assurez son remplacement avec Chloé Démo du lundi 4 janvier 2027 au mardi 5 janvier 2027 (2 jours ouvrés).',
    );
  });

  it('annonce l’annulation du remplacement', () => {
    expect(
      interimCancelledNotice({
        absentName: 'Ada Lovelace',
        leaveTypeName: 'Congé annuel',
        startDate: day('2027-01-04'),
        endDate: day('2027-01-08'),
      }).message,
    ).toBe(
      'Ada Lovelace a annulé son congé (Congé annuel) du lundi 4 janvier 2027 au vendredi 8 janvier 2027 : vous n’avez plus à assurer ce remplacement.',
    );
  });
});
