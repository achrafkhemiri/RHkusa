import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import { JobSheetsService } from './job-sheets.service';

describe('JobSheetsService', () => {
  const transaction = {
    jobSheet: { update: jest.fn() },
    jobSheetAssignment: {
      create: jest.fn(),
      update: jest.fn(),
      findMany: jest.fn(),
    },
    employeeHistory: { create: jest.fn() },
    employee: { findUnique: jest.fn(), findMany: jest.fn() },
  };
  const prisma = {
    employee: { findUnique: jest.fn(), count: jest.fn() },
    user: { findMany: jest.fn() },
    jobSheet: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
    jobSheetCategory: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      count: jest.fn(),
      createMany: jest.fn(),
      create: jest.fn(),
      delete: jest.fn(),
    },
    jobSheetAssignment: {
      findMany: jest.fn(),
      count: jest.fn(),
      deleteMany: jest.fn(),
    },
    $transaction: jest.fn((work: unknown) =>
      typeof work === 'function'
        ? (work as (tx: typeof transaction) => unknown)(transaction)
        : Promise.all(work as unknown[]),
    ),
  };
  const notifyUser = jest.fn();
  const service = new JobSheetsService(
    prisma as unknown as PrismaService,
    { notifyUser } as unknown as NotificationsService,
  );
  const hr: Pick<AuthenticatedUser, 'id' | 'access' | 'permissions'> = {
    id: 'hr',
    permissions: ['jobsheet.read', 'jobsheet.manage'],
    access: undefined,
  };
  const sheet = (id: string, status = 'ACTIVE') => ({
    id,
    title: `Fiche ${id}`,
    status,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.jobSheetAssignment.findMany.mockReset();
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp', companyId: 'c' });
    transaction.employee.findUnique.mockResolvedValue({ userId: 'emp-user' });
    prisma.user.findMany.mockResolvedValue([]);
    prisma.jobSheetCategory.findUnique.mockResolvedValue({ id: 'cat' });
  });

  it('crée les catégories habituelles au premier démarrage seulement', async () => {
    prisma.jobSheetCategory.count.mockResolvedValueOnce(0);
    await service.onModuleInit();
    const [[{ data }]] = prisma.jobSheetCategory.createMany.mock.calls as [
      [{ data: { name: string }[] }],
    ];
    expect(data.map((category) => category.name)).toContain('Fiche de poste');

    prisma.jobSheetCategory.count.mockResolvedValueOnce(3);
    await service.onModuleInit();
    expect(prisma.jobSheetCategory.createMany).toHaveBeenCalledTimes(1);
  });

  it('refuse de supprimer une catégorie qui contient des fiches', async () => {
    prisma.jobSheet.count.mockResolvedValue(2);
    await expect(service.deleteCategory('cat')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.jobSheetCategory.delete).not.toHaveBeenCalled();
  });

  it('crée une fiche avec le code suivant et un contenu nettoyé', async () => {
    prisma.jobSheet.findMany.mockResolvedValue([{ code: 'FCH-004' }]);
    prisma.jobSheet.create.mockImplementation((args: unknown) =>
      Promise.resolve(args),
    );
    await service.createSheet(
      {
        title: ' Fiche de poste — Comptable ',
        categoryId: 'cat',
        contentHtml:
          '<p onclick="x()">Tenir la comptabilité</p><script>1</script>',
      },
      hr,
    );
    const [[{ data }]] = prisma.jobSheet.create.mock.calls as [
      [{ data: Record<string, unknown> }],
    ];
    expect(data).toMatchObject({
      code: 'FCH-005',
      title: 'Fiche de poste — Comptable',
      contentHtml: '<p>Tenir la comptabilité</p>',
      status: 'DRAFT',
      allowDownload: true,
    });
  });

  it('crée une fiche active affectée aux employés choisis, qui sont prévenus', async () => {
    prisma.jobSheet.findMany.mockResolvedValue([]);
    prisma.jobSheet.create.mockResolvedValue({
      id: 'new',
      title: 'Fiche de poste',
      status: 'ACTIVE',
    });
    prisma.employee.count.mockResolvedValue(2);
    transaction.jobSheetAssignment.findMany.mockResolvedValue([]);
    transaction.employee.findMany.mockResolvedValue([
      { userId: 'u1' },
      { userId: null },
    ]);

    await service.createSheet(
      {
        title: 'Fiche de poste',
        categoryId: 'cat',
        contentHtml: '<p>Missions</p>',
        status: 'ACTIVE',
        employeeIds: ['e1', 'e2', 'e1'],
      },
      hr,
    );

    expect(prisma.employee.count).toHaveBeenCalledWith({
      where: { id: { in: ['e1', 'e2'] }, status: 'ACTIVE' },
    });
    expect(transaction.jobSheetAssignment.create).toHaveBeenCalledTimes(2);
    expect(transaction.jobSheetAssignment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        sheetId: 'new',
        employeeId: 'e1',
        assignedById: 'hr',
      }) as unknown,
    });
    expect(transaction.employeeHistory.create).toHaveBeenCalledTimes(2);
    expect(notifyUser).toHaveBeenCalledTimes(1);
    expect(notifyUser).toHaveBeenCalledWith(transaction, 'u1', {
      type: 'JOB_SHEET_ASSIGNED',
      title: 'Nouvelle fiche fonctionnelle',
      message: 'La fiche « Fiche de poste » vous a été attribuée.',
      entityId: 'new',
    });
  });

  it('brouillon : affecté sans prévenir (l’employé la verra une fois active)', async () => {
    prisma.jobSheet.findMany.mockResolvedValue([]);
    prisma.jobSheet.create.mockResolvedValue({
      id: 'new',
      title: 'Brouillon',
      status: 'DRAFT',
    });
    prisma.employee.count.mockResolvedValue(1);
    transaction.jobSheetAssignment.findMany.mockResolvedValue([]);

    await service.createSheet(
      {
        title: 'Brouillon',
        categoryId: 'cat',
        contentHtml: '<p>Texte</p>',
        employeeIds: ['e1'],
      },
      hr,
    );

    expect(transaction.jobSheetAssignment.create).toHaveBeenCalledTimes(1);
    expect(notifyUser).not.toHaveBeenCalled();
  });

  it('refuse un employé inactif ou hors périmètre, avant de créer la fiche', async () => {
    prisma.employee.count.mockResolvedValue(1);
    await expect(
      service.createSheet(
        {
          title: 'Fiche',
          categoryId: 'cat',
          contentHtml: '<p>Texte</p>',
          employeeIds: ['e1', 'ailleurs'],
        },
        hr,
      ),
    ).rejects.toThrow('hors de votre périmètre');
    expect(prisma.jobSheet.create).not.toHaveBeenCalled();
  });

  it('modification : ajoute les nouveaux employés et retire les absents', async () => {
    prisma.jobSheet.findUnique.mockResolvedValue({
      ...sheet('s1'),
      contentHtml: '<p>Texte</p>',
    });
    transaction.jobSheet.update.mockResolvedValue({
      id: 's1',
      title: 'Fiche s1',
      version: 1,
    });
    prisma.employee.count.mockResolvedValue(2);
    transaction.jobSheetAssignment.findMany.mockResolvedValue([
      { id: 'a-old', employeeId: 'e-old' },
      { id: 'a-keep', employeeId: 'e-keep' },
    ]);
    transaction.employee.findMany.mockResolvedValue([{ userId: 'u-new' }]);

    await service.updateSheet('s1', { employeeIds: ['e-keep', 'e-new'] }, hr);

    expect(transaction.jobSheetAssignment.update).toHaveBeenCalledWith({
      where: { id: 'a-old' },
      data: expect.objectContaining({ removedById: 'hr' }) as unknown,
    });
    expect(transaction.jobSheetAssignment.create).toHaveBeenCalledTimes(1);
    expect(transaction.jobSheetAssignment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ employeeId: 'e-new' }) as unknown,
    });
    expect(notifyUser).toHaveBeenCalledTimes(1);
    expect(notifyUser).toHaveBeenCalledWith(
      transaction,
      'u-new',
      expect.objectContaining({ type: 'JOB_SHEET_ASSIGNED' }),
    );
  });

  it('refuse un contenu vide', async () => {
    await expect(
      service.createSheet(
        { title: 'Vide', categoryId: 'cat', contentHtml: '<p> </p>' },
        hr,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('modifier le contenu d’une fiche active passe à la version suivante et prévient les employés', async () => {
    prisma.jobSheet.findUnique.mockResolvedValue({
      ...sheet('s1'),
      contentHtml: '<p>Ancien</p>',
    });
    transaction.jobSheet.update.mockResolvedValue({
      id: 's1',
      title: 'Fiche s1',
      version: 3,
    });
    transaction.jobSheetAssignment.findMany.mockResolvedValue([
      { employee: { userId: 'u1' } },
      { employee: { userId: null } },
      { employee: { userId: 'u1' } },
    ]);
    await service.updateSheet('s1', { contentHtml: '<p>Nouveau</p>' }, hr);
    const [[{ data }]] = transaction.jobSheet.update.mock.calls as [
      [{ data: Record<string, unknown> }],
    ];
    expect(data.version).toEqual({ increment: 1 });
    expect(notifyUser).toHaveBeenCalledTimes(1);
    expect(notifyUser).toHaveBeenCalledWith(transaction, 'u1', {
      type: 'JOB_SHEET_UPDATED',
      title: 'Fiche fonctionnelle mise à jour',
      message: 'La fiche « Fiche s1 » a été mise à jour (version 3).',
      entityId: 's1',
    });
  });

  it('changer seulement le résumé ne change pas la version et ne prévient personne', async () => {
    prisma.jobSheet.findUnique.mockResolvedValue({
      ...sheet('s1'),
      contentHtml: '<p>Texte</p>',
    });
    transaction.jobSheet.update.mockResolvedValue({ id: 's1', version: 1 });
    await service.updateSheet('s1', { summary: 'Résumé' }, hr);
    const [[{ data }]] = transaction.jobSheet.update.mock.calls as [
      [{ data: Record<string, unknown> }],
    ];
    expect(data.version).toBeUndefined();
    expect(notifyUser).not.toHaveBeenCalled();
  });

  it('refuse de supprimer une fiche encore attribuée', async () => {
    prisma.jobSheet.findUnique.mockResolvedValue(sheet('s1'));
    prisma.jobSheetAssignment.count.mockResolvedValue(1);
    await expect(service.deleteSheet('s1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.jobSheet.delete).not.toHaveBeenCalled();
  });

  it('attribue les nouvelles fiches, retire les absentes, garde l’historique et prévient l’employé', async () => {
    prisma.jobSheetAssignment.findMany
      // Fiches en cours de l'employé : s1 et s2
      .mockResolvedValueOnce([
        { id: 'a1', sheetId: 's1', sheet: { id: 's1', title: 'Fiche s1' } },
        { id: 'a2', sheetId: 's2', sheet: { id: 's2', title: 'Fiche s2' } },
      ])
      // Relecture (employeeSheets)
      .mockResolvedValueOnce([]);
    prisma.jobSheet.findMany.mockResolvedValue([sheet('s1'), sheet('s3')]);

    await service.setEmployeeSheets(hr, 'emp', ['s1', 's3']);

    expect(transaction.jobSheetAssignment.update).toHaveBeenCalledWith({
      where: { id: 'a2' },
      data: { removedAt: expect.any(Date) as unknown, removedById: 'hr' },
    });
    expect(transaction.jobSheetAssignment.create).toHaveBeenCalledTimes(1);
    expect(transaction.jobSheetAssignment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        sheetId: 's3',
        employeeId: 'emp',
        assignedById: 'hr',
      }) as unknown,
    });
    const [[{ data: history }]] = transaction.employeeHistory.create.mock
      .calls as [[{ data: { description: string } }]];
    expect(history.description).toBe(
      'Fiches fonctionnelles : attribuée(s) « Fiche s3 » ; retirée(s) « Fiche s2 »',
    );
    expect(notifyUser).toHaveBeenCalledWith(transaction, 'emp-user', {
      type: 'JOB_SHEET_ASSIGNED',
      title: 'Nouvelle fiche fonctionnelle',
      message: 'La fiche « Fiche s3 » vous a été attribuée.',
      entityId: 's3',
    });
  });

  it('n’attribue pas une fiche en brouillon ou archivée, mais garde une fiche déjà attribuée', async () => {
    prisma.jobSheetAssignment.findMany.mockResolvedValueOnce([
      { id: 'a1', sheetId: 's1', sheet: { id: 's1', title: 'Fiche s1' } },
    ]);
    prisma.jobSheet.findMany.mockResolvedValue([
      sheet('s1', 'ARCHIVED'),
      sheet('s2', 'DRAFT'),
    ]);
    await expect(
      service.setEmployeeSheets(hr, 'emp', ['s1', 's2']),
    ).rejects.toThrow('Seules les fiches actives s’attribuent : « Fiche s2 ».');

    prisma.jobSheetAssignment.findMany
      .mockResolvedValueOnce([
        { id: 'a1', sheetId: 's1', sheet: { id: 's1', title: 'Fiche s1' } },
      ])
      .mockResolvedValueOnce([]);
    prisma.jobSheet.findMany.mockResolvedValue([sheet('s1', 'ARCHIVED')]);
    await service.setEmployeeSheets(hr, 'emp', ['s1']);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuse l’attribution sans la permission de gestion', async () => {
    await expect(
      service.setEmployeeSheets(
        { ...hr, permissions: ['jobsheet.read'] },
        'emp',
        ['s1'],
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('mes fiches : seulement les attributions en cours de fiches actives', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp' });
    prisma.jobSheetAssignment.findMany.mockResolvedValue([
      {
        assignedAt: new Date('2026-12-01'),
        sheet: { id: 's1', title: 'Fiche s1', contentHtml: '<p>x</p>' },
      },
    ]);
    await expect(service.mySheets('emp-user')).resolves.toEqual([
      {
        id: 's1',
        title: 'Fiche s1',
        contentHtml: '<p>x</p>',
        assignedAt: new Date('2026-12-01'),
      },
    ]);
    const [[{ where }]] = prisma.jobSheetAssignment.findMany.mock.calls as [
      [{ where: Record<string, unknown> }],
    ];
    expect(where).toMatchObject({
      employeeId: 'emp',
      sheet: { status: 'ACTIVE' },
    });
  });
});
