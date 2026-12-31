import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { AccountService } from './account.service';
import type { AuthenticatedUser } from './auth.types';

const PASSWORD = 'MotDePasse!2026';

describe('AccountService', () => {
  let service: AccountService;
  let passwordHash: string;
  const transactionMock = {
    user: { update: jest.fn() },
    employee: { update: jest.fn() },
  };
  const prismaMock = {
    user: { findUnique: jest.fn(), findFirst: jest.fn() },
    employee: { findFirst: jest.fn() },
    $transaction: jest.fn(
      (callback: (transaction: typeof transactionMock) => unknown) =>
        callback(transactionMock),
    ),
  };
  const admin = {
    id: 'admin-id',
    email: 'achraf@kusa.tn',
    roles: ['ADMIN'],
    permissions: [],
    mustChangePassword: false,
  } satisfies AuthenticatedUser;
  const stored = (overrides: Record<string, unknown> = {}) => ({
    id: 'admin-id',
    username: 'admin',
    email: 'achraf@kusa.tn',
    firstName: null,
    lastName: null,
    passwordHash,
    employee: null,
    ...overrides,
  });

  beforeAll(async () => {
    passwordHash = await argon2.hash(PASSWORD);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    prismaMock.user.findUnique.mockResolvedValue(stored());
    prismaMock.user.findFirst.mockResolvedValue(null);
    prismaMock.employee.findFirst.mockResolvedValue(null);
    service = new AccountService(prismaMock as never);
  });

  it('montre le compte : modifiable par le super administrateur seulement', async () => {
    await expect(service.profile(admin)).resolves.toEqual({
      username: 'admin',
      email: 'achraf@kusa.tn',
      firstName: null,
      lastName: null,
      hasEmployee: false,
      canEdit: true,
    });
    await expect(
      service.profile({ ...admin, roles: ['EMPLOYEE'] }),
    ).resolves.toEqual(expect.objectContaining({ canEdit: false }));
  });

  it('change le nom d’utilisateur, l’e-mail et le nom affiché avec le mot de passe actuel', async () => {
    await service.update(admin, {
      username: 'achraf.admin',
      email: 'Direction@Kusa.tn',
      firstName: '  Achraf ',
      lastName: 'Khemiri',
      currentPassword: PASSWORD,
    });

    expect(transactionMock.user.update).toHaveBeenCalledWith({
      where: { id: 'admin-id' },
      data: {
        username: 'achraf.admin',
        email: 'direction@kusa.tn',
        firstName: 'Achraf',
        lastName: 'Khemiri',
      },
    });
    expect(transactionMock.employee.update).not.toHaveBeenCalled();
  });

  it('le nom affiché seul ne demande pas le mot de passe', async () => {
    await service.update(admin, { firstName: 'Achraf', lastName: '' });

    expect(transactionMock.user.update).toHaveBeenCalledWith({
      where: { id: 'admin-id' },
      data: { firstName: 'Achraf', lastName: null },
    });
  });

  it('refuse un changement d’identifiant sans le bon mot de passe', async () => {
    await expect(
      service.update(admin, { username: 'nouveau' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update(admin, { email: 'x@kusa.tn', currentPassword: 'faux' }),
    ).rejects.toThrow('Le mot de passe actuel est incorrect');
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('refuse un nom d’utilisateur ou un e-mail déjà utilisé', async () => {
    prismaMock.user.findFirst.mockResolvedValueOnce({ id: 'other' });
    await expect(
      service.update(admin, { username: 'pris', currentPassword: PASSWORD }),
    ).rejects.toBeInstanceOf(ConflictException);

    prismaMock.employee.findFirst.mockResolvedValueOnce({ id: 'emp-1' });
    await expect(
      service.update(admin, {
        email: 'employe@kusa.tn',
        currentPassword: PASSWORD,
      }),
    ).rejects.toThrow('Cette adresse e-mail est déjà utilisée.');
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('garde l’e-mail de la fiche employé liée identique à celui du compte', async () => {
    prismaMock.user.findUnique.mockResolvedValue(
      stored({ employee: { id: 'emp-admin' } }),
    );

    await service.update(admin, {
      email: 'nouveau@kusa.tn',
      currentPassword: PASSWORD,
    });

    expect(prismaMock.employee.findFirst).toHaveBeenCalledWith({
      where: { email: 'nouveau@kusa.tn', id: { not: 'emp-admin' } },
      select: { id: true },
    });
    expect(transactionMock.employee.update).toHaveBeenCalledWith({
      where: { id: 'emp-admin' },
      data: { email: 'nouveau@kusa.tn' },
    });
  });

  it('refuse les autres comptes : leurs identifiants se règlent depuis la fiche', async () => {
    await expect(
      service.update({ ...admin, roles: ['RH'] }, { firstName: 'X' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
