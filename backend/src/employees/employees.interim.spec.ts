import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import type { UsersService } from '../users/users.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { EmployeesService } from './employees.service';

describe('EmployeesService — binômes d’intérim (réciproques)', () => {
  const transaction = {
    interimLink: { create: jest.fn(), delete: jest.fn() },
    employeeHistory: { create: jest.fn() },
  };
  const prisma = {
    employee: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    interimLink: { findMany: jest.fn() },
    $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) =>
      callback(transaction),
    ),
  };
  const service = new EmployeesService(
    prisma as unknown as PrismaService,
    {} as UsersService,
  );
  // Un RH qui voit toute l'organisation.
  const actor: Pick<AuthenticatedUser, 'id' | 'access' | 'permissions'> = {
    id: 'actor',
    permissions: ['employee.all.read', 'employee.manage'],
    access: undefined,
  };
  const partner = (id: string, firstName: string, extra = {}) => ({
    id,
    employeeNumber: `EMP-${id}`,
    firstName,
    lastName: 'Test',
    status: 'ACTIVE',
    companyId: 'company',
    ...extra,
  });
  const people: Record<string, ReturnType<typeof partner>> = {
    b: partner('b', 'Bilal'),
    c: partner('c', 'Chloé'),
    d: partner('d', 'Driss'),
  };
  let reach: jest.SpyInstance;
  const descriptions = () =>
    (
      transaction.employeeHistory.create.mock.calls as [
        { data: { employeeId: string; description: string } },
      ][]
    ).map(([{ data }]) => `${data.employeeId} : ${data.description}`);

  beforeEach(() => {
    jest.clearAllMocks();
    reach = jest.spyOn(service, 'assertReach').mockResolvedValue(undefined);
    prisma.employee.findUnique.mockResolvedValue({
      id: 'm',
      firstName: 'Mona',
      lastName: 'Test',
      companyId: 'company',
    });
    prisma.employee.findMany.mockImplementation(
      ({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(where.id.in.map((id) => people[id]).filter(Boolean)),
    );
    // Mona a déjà Driss comme binôme (Mona est côté B : « d » < « m »).
    prisma.interimLink.findMany.mockResolvedValue([
      { id: 'link-d', employeeAId: 'd', employeeBId: 'm' },
    ]);
    prisma.employee.findUniqueOrThrow.mockResolvedValue({
      id: 'm',
      interimLinksA: [],
      interimLinksB: [{ employeeA: people.b }, { employeeA: people.c }],
    });
  });

  it('ajoute plusieurs binômes, retire ceux qui ne sont plus choisis, des deux côtés', async () => {
    await expect(service.setInterims('m', ['c', 'b'], actor)).resolves.toEqual({
      id: 'm',
      interims: [people.b, people.c],
    });

    // Une seule relation par paire, rangée dans l'ordre des identifiants.
    expect(transaction.interimLink.create.mock.calls).toEqual([
      [{ data: { employeeAId: 'c', employeeBId: 'm', createdById: 'actor' } }],
      [{ data: { employeeAId: 'b', employeeBId: 'm', createdById: 'actor' } }],
    ]);
    expect(transaction.interimLink.delete).toHaveBeenCalledWith({
      where: { id: 'link-d' },
    });
    // Chaque changement est inscrit dans l'historique des deux employés.
    expect(descriptions()).toEqual([
      'm : Binôme d’intérim avec Chloé Test (EMP-c)',
      'c : Binôme d’intérim avec Mona Test',
      'm : Binôme d’intérim avec Bilal Test (EMP-b)',
      'b : Binôme d’intérim avec Mona Test',
      'm : Binôme d’intérim retiré : Driss Test',
      'd : Binôme d’intérim retiré : Mona Test',
    ]);
  });

  it('ne recrée pas un binôme existant (quel que soit le côté)', async () => {
    await service.setInterims('m', ['d'], actor);
    expect(transaction.interimLink.create).not.toHaveBeenCalled();
    expect(transaction.interimLink.delete).not.toHaveBeenCalled();
  });

  it('vérifie que le nouveau binôme est visible par la personne qui l’affecte', async () => {
    await service.setInterims('m', ['d', 'b'], actor);
    expect(reach).toHaveBeenCalledTimes(1);
    expect(reach).toHaveBeenCalledWith(actor, 'employee.all.read', 'b');
  });

  it.each([
    ['soi-même', 'm', BadRequestException],
    ['un employé introuvable', 'ghost', NotFoundException],
  ])('refuse %s', async (_label, id, error) => {
    await expect(service.setInterims('m', [id], actor)).rejects.toBeInstanceOf(
      error,
    );
    expect(transaction.interimLink.create).not.toHaveBeenCalled();
  });

  it.each([
    ['désactivé', { status: 'INACTIVE' }],
    ['d’une autre entreprise', { companyId: 'other' }],
  ])('refuse un collègue %s', async (_label, extra) => {
    people.x = partner('x', 'Xavier', extra);
    await expect(service.setInterims('m', ['x'], actor)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(transaction.interimLink.create).not.toHaveBeenCalled();
  });
});
