import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

const INITIAL_PASSWORD = '123456789123';

describe('AuthService.changePassword', () => {
  let service: AuthService;
  let passwordHash: string;
  const transactionMock = {
    user: { update: jest.fn() },
    refreshToken: { updateMany: jest.fn(), create: jest.fn() },
  };
  const prismaMock = {
    user: { findUnique: jest.fn() },
    $transaction: jest.fn(
      (callback: (transaction: typeof transactionMock) => unknown) =>
        callback(transactionMock),
    ),
  };

  beforeAll(async () => {
    passwordHash = await argon2.hash(INITIAL_PASSWORD);
    process.env.JWT_ACCESS_SECRET = 'a'.repeat(40);
    process.env.JWT_REFRESH_SECRET = 'b'.repeat(40);
    process.env.JWT_ACCESS_TTL_SECONDS = '900';
    process.env.JWT_REFRESH_TTL_DAYS = '7';
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'employe@example.test',
      status: 'ACTIVE',
      passwordHash,
      mustChangePassword: true,
      roles: [],
    });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();
    service = module.get(AuthService);
  });

  it('remplace le mot de passe initial, lève l’obligation et ouvre une nouvelle session', async () => {
    const result = await service.changePassword(
      'user-1',
      INITIAL_PASSWORD,
      'Nouveau-mot-de-passe-1',
    );

    const update = transactionMock.user.update.mock.calls[0] as [
      { data: { passwordHash: string; mustChangePassword: boolean } },
    ];
    expect(update[0].data.mustChangePassword).toBe(false);
    expect(
      await argon2.verify(
        update[0].data.passwordHash,
        'Nouveau-mot-de-passe-1',
      ),
    ).toBe(true);
    expect(transactionMock.refreshToken.updateMany).toHaveBeenCalled();
    expect(transactionMock.refreshToken.create).toHaveBeenCalled();
    expect(result.user.mustChangePassword).toBe(false);
    expect(result.accessToken).toBeTruthy();
  });

  it('refuse un mot de passe actuel incorrect', async () => {
    await expect(
      service.changePassword('user-1', 'mauvais', 'Nouveau-mot-de-passe-1'),
    ).rejects.toThrow('Le mot de passe actuel est incorrect');
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('refuse de garder le mot de passe initial', async () => {
    await expect(
      service.changePassword('user-1', INITIAL_PASSWORD, INITIAL_PASSWORD),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('refuse un compte inactif', async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'user-1',
      status: 'INACTIVE',
    });
    await expect(
      service.changePassword(
        'user-1',
        INITIAL_PASSWORD,
        'Autre-mot-de-passe-1',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
