import { LeaveAccrualMethod } from '@prisma/client';
import {
  AccrualRule,
  accruedDaysForYear,
  carriedOverDays,
  roundDays,
} from './leave-accrual';

const rule = (overrides: Partial<AccrualRule>): AccrualRule => ({
  accrualMethod: LeaveAccrualMethod.MONTHLY,
  accrualDays: 1.5,
  accrueAtPeriodStart: true,
  prorateOnHire: true,
  maxDaysPerYear: null,
  carryOverMaxDays: null,
  ...overrides,
});
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe('accruedDaysForYear', () => {
  describe('mensuel', () => {
    it('1,5 jour par mois commencé : 12 mois en décembre = 18 jours', () => {
      expect(accruedDaysForYear(rule({}), null, 2026, day('2026-12-16'))).toBe(
        18,
      );
    });

    it('2,2 jours par mois : 3 mois en mars = 6,6 jours', () => {
      expect(
        accruedDaysForYear(
          rule({ accrualDays: 2.2 }),
          null,
          2026,
          day('2026-03-01'),
        ),
      ).toBe(6.6);
    });

    it('crédit en fin de mois : le mois en cours ne compte qu’à son dernier jour', () => {
      const endOfMonth = rule({ accrueAtPeriodStart: false });
      expect(
        accruedDaysForYear(endOfMonth, null, 2026, day('2026-03-15')),
      ).toBe(3);
      expect(
        accruedDaysForYear(endOfMonth, null, 2026, day('2026-03-31')),
      ).toBe(4.5);
      expect(
        accruedDaysForYear(endOfMonth, null, 2026, day('2026-01-10')),
      ).toBe(0);
    });

    it('commence au mois d’embauche', () => {
      expect(
        accruedDaysForYear(
          rule({}),
          day('2026-10-20'),
          2026,
          day('2026-12-16'),
        ),
      ).toBe(4.5);
    });

    it('année passée complète, année future et embauche future = 0', () => {
      expect(accruedDaysForYear(rule({}), null, 2025, day('2026-02-01'))).toBe(
        18,
      );
      expect(accruedDaysForYear(rule({}), null, 2027, day('2026-12-16'))).toBe(
        0,
      );
      expect(
        accruedDaysForYear(
          rule({}),
          day('2027-01-05'),
          2026,
          day('2026-12-16'),
        ),
      ).toBe(0);
      expect(
        accruedDaysForYear(
          rule({}),
          day('2026-12-20'),
          2026,
          day('2026-12-16'),
        ),
      ).toBe(0);
    });

    it('respecte le plafond annuel', () => {
      expect(
        accruedDaysForYear(
          rule({ maxDaysPerYear: 15 }),
          null,
          2026,
          day('2026-12-16'),
        ),
      ).toBe(15);
    });
  });

  describe('annuel', () => {
    const sick = rule({
      accrualMethod: LeaveAccrualMethod.ANNUAL,
      accrualDays: 3,
    });

    it('maladie : 3 jours par an dès janvier', () => {
      expect(accruedDaysForYear(sick, null, 2026, day('2026-01-01'))).toBe(3);
    });

    it('au prorata l’année d’embauche (juillet → 6/12)', () => {
      expect(
        accruedDaysForYear(sick, day('2026-07-01'), 2026, day('2026-12-16')),
      ).toBe(1.5);
      expect(
        accruedDaysForYear(
          { ...sick, prorateOnHire: false },
          day('2026-07-01'),
          2026,
          day('2026-12-16'),
        ),
      ).toBe(3);
    });

    it('crédit en fin d’année : seulement le 31 décembre', () => {
      const atEnd = { ...sick, accrueAtPeriodStart: false };
      expect(accruedDaysForYear(atEnd, null, 2026, day('2026-12-30'))).toBe(0);
      expect(accruedDaysForYear(atEnd, null, 2026, day('2026-12-31'))).toBe(3);
    });
  });

  it('manuel : aucun calcul', () => {
    expect(
      accruedDaysForYear(
        rule({ accrualMethod: LeaveAccrualMethod.MANUAL }),
        null,
        2026,
        day('2026-12-16'),
      ),
    ).toBe(0);
  });
});

describe('carriedOverDays', () => {
  it('reporte le reliquat dans la limite autorisée', () => {
    const previous = { entitledDays: 18, usedDays: 10 };
    expect(carriedOverDays({ carryOverMaxDays: 5 }, previous)).toBe(5);
    expect(carriedOverDays({ carryOverMaxDays: 30 }, previous)).toBe(8);
  });

  it('aucun report sans règle, sans solde ou avec un reliquat négatif', () => {
    expect(
      carriedOverDays(
        { carryOverMaxDays: null },
        { entitledDays: 18, usedDays: 0 },
      ),
    ).toBe(0);
    expect(carriedOverDays({ carryOverMaxDays: 5 }, null)).toBe(0);
    expect(
      carriedOverDays(
        { carryOverMaxDays: 5 },
        { entitledDays: 2, usedDays: 4 },
      ),
    ).toBe(0);
  });
});

it('roundDays arrondit à deux décimales', () => {
  expect(roundDays(2.2 * 3)).toBe(6.6);
  expect(roundDays(1.005)).toBe(1.01);
});

describe('date d’initialisation des soldes (solde initial saisi)', () => {
  // Congé annuel : 1,5 j crédité à la fin de chaque mois ; initialisation le 23/06/2027.
  const monthly = rule({ accrueAtPeriodStart: false });
  const hired = day('2025-03-01');
  const start = day('2027-06-23');
  const accrued = (r: AccrualRule, today: string, year = 2027) =>
    accruedDaysForYear(r, hired, year, day(today), start);

  it('option A : le mois d’initialisation est compris, juillet est le premier mois calculé', () => {
    expect(accrued(monthly, '2027-06-30')).toBe(0);
    expect(accrued(monthly, '2027-07-30')).toBe(0);
    expect(accrued(monthly, '2027-07-31')).toBe(1.5);
    expect(accrued(monthly, '2027-12-31')).toBe(9);
  });

  it('option B : prorata des jours restants du mois (7/30 × 1,5 = 0,35)', () => {
    const prorated = { ...monthly, prorateOpeningPeriod: true };
    expect(accrued(prorated, '2027-06-29')).toBe(0);
    expect(accrued(prorated, '2027-06-30')).toBe(0.35);
    expect(accrued(prorated, '2027-12-31')).toBe(9.35);
  });

  it('rien avant l’année d’initialisation ; les années suivantes sont complètes', () => {
    expect(accrued(monthly, '2027-12-31', 2026)).toBe(0);
    expect(accrued(monthly, '2028-12-31', 2028)).toBe(18);
    expect(accrued(monthly, '2028-01-31', 2028)).toBe(1.5);
  });

  it('plafond annuel : la part déjà comprise dans le solde initial est déduite', () => {
    // Janvier à juin (9 j) sont dans le solde initial : il reste 12 − 9 = 3 j à acquérir.
    expect(accrued({ ...monthly, maxDaysPerYear: 12 }, '2027-12-31')).toBe(3);
    expect(accrued({ ...monthly, maxDaysPerYear: 18 }, '2027-12-31')).toBe(9);
  });

  it('type annuel : année comprise (A) ou prorata des jours restants de l’année (B)', () => {
    const yearly = rule({
      accrualMethod: LeaveAccrualMethod.ANNUAL,
      accrualDays: 3,
      accrueAtPeriodStart: true,
    });
    expect(accrued(yearly, '2027-07-01')).toBe(0);
    // 23/06 : 174e jour sur 365, il reste 191 jours → 3 × 191/365 = 1,57.
    expect(
      accrued({ ...yearly, prorateOpeningPeriod: true }, '2027-07-01'),
    ).toBe(1.57);
    expect(accrued(yearly, '2028-01-01', 2028)).toBe(3);
  });

  it('initialisation future : rien n’est encore acquis', () => {
    expect(
      accruedDaysForYear(monthly, hired, 2027, day('2027-06-10'), start),
    ).toBe(0);
  });
});

describe('report du reliquat activé', () => {
  const previous = { entitledDays: 14, usedDays: 3 };

  it('sans maximum : tout le reliquat est reporté', () => {
    expect(
      carriedOverDays(
        { carryOverEnabled: true, carryOverMaxDays: null },
        previous,
      ),
    ).toBe(11);
  });

  it('avec un maximum : le plus petit des deux', () => {
    expect(
      carriedOverDays(
        { carryOverEnabled: true, carryOverMaxDays: 10 },
        previous,
      ),
    ).toBe(10);
  });

  it('désactivé : rien, même avec un maximum enregistré', () => {
    expect(
      carriedOverDays(
        { carryOverEnabled: false, carryOverMaxDays: 10 },
        previous,
      ),
    ).toBe(0);
  });
});
