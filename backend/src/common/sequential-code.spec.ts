import { Prisma } from '@prisma/client';
import {
  createWithSequentialCode,
  nextAccountCode,
  nextSequentialCode,
} from './sequential-code';

describe('codes automatiques', () => {
  it('prend le numéro suivant du préfixe, en ignorant les autres codes', () => {
    expect(nextSequentialCode('CONG', [], 3)).toBe('CONG-001');
    expect(
      nextSequentialCode('CONG', ['ANNUAL', 'CONG-002', 'CONG-010', null], 3),
    ).toBe('CONG-011');
    expect(nextSequentialCode('MVT', ['MVT-0009'])).toBe('MVT-0010');
    expect(nextSequentialCode('ATT', ['ATT-999'], 3)).toBe('ATT-1000');
  });

  it('numérote les comptes dans leur classe', () => {
    expect(nextAccountCode(5000, ['5120', '5300', '6000', '4110'])).toBe(
      '5301',
    );
    expect(nextAccountCode(7000, ['5120'])).toBe('7000');
    expect(nextAccountCode(1000, ['1000', 'CAPITAL'])).toBe('1001');
  });

  it('recalcule le code si une création simultanée l’a pris', async () => {
    const conflict = new Prisma.PrismaClientKnownRequestError('unique', {
      code: 'P2002',
      clientVersion: 'test',
    });
    const codes = ['JUR-0001', 'JUR-0002'];
    const create = jest
      .fn()
      .mockRejectedValueOnce(conflict)
      .mockImplementation((code: string) => Promise.resolve({ code }));

    const result = await createWithSequentialCode({
      nextCode: () => Promise.resolve(codes.shift()!),
      create,
    });

    expect(result).toEqual({ code: 'JUR-0002' });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('ne masque pas les autres erreurs', async () => {
    await expect(
      createWithSequentialCode({
        nextCode: () => Promise.resolve('X-1'),
        create: () => Promise.reject(new Error('panne')),
      }),
    ).rejects.toThrow('panne');
  });
});
