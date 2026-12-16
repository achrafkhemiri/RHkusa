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
