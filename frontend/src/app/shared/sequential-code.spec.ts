import { ACCOUNT_CLASS_BASE, nextAccountCode, nextSequentialCode, previewCode } from './sequential-code';

describe('sequential-code (aperçu des codes automatiques)', () => {
  it('prend le numéro suivant du préfixe, en ignorant les codes manuels', () => {
    expect(previewCode('leaveType', ['ANNUAL', 'SICK'])).toBe('CONG-001');
    expect(previewCode('leaveType', ['CONG-002', 'CONG-010'])).toBe('CONG-011');
    expect(previewCode('movement', ['MVT-0009', null])).toBe('MVT-0010');
    expect(nextSequentialCode('ROLE', ['ROLE-999'], 3)).toBe('ROLE-1000');
  });

  it('numérote un compte dans la classe de sa catégorie', () => {
    const accounts = ['1000', '4010', '4110', '5120', '5300', '6000', '7000'];
    expect(nextAccountCode(ACCOUNT_CLASS_BASE.ASSET, accounts)).toBe('5301');
    expect(nextAccountCode(ACCOUNT_CLASS_BASE.REVENUE, accounts)).toBe('7001');
    expect(nextAccountCode(ACCOUNT_CLASS_BASE.EQUITY, [])).toBe('1000');
  });
});
