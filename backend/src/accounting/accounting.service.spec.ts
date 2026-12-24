import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { AccountingService } from './accounting.service';

describe('AccountingService', () => {
  let service: AccountingService;
  const transactionMock = {
    journal: { findUnique: jest.fn() },
    account: { findMany: jest.fn() },
    journalEntry: { create: jest.fn(), findUnique: jest.fn() },
    financialMovement: { deleteMany: jest.fn() },
    journalLine: { deleteMany: jest.fn() },
  };
  const prismaMock = {
    $transaction: jest.fn(),
    journalEntry: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
    },
    financialMovement: { findMany: jest.fn() },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    // Aucune référence existante : la prochaine est ECR-0001 / MVT-0001.
    prismaMock.journalEntry.findMany.mockResolvedValue([]);
    prismaMock.financialMovement.findMany.mockResolvedValue([]);
    prismaMock.$transaction.mockImplementation(
      (callback: (transaction: typeof transactionMock) => Promise<unknown>) =>
        callback(transactionMock),
    );
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AccountingService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();
    service = module.get(AccountingService);
  });

  it('rejects a journal entry when total debits differ from total credits', async () => {
    transactionMock.journal.findUnique.mockResolvedValue({
      id: 'journal-id',
      isActive: true,
    });
    transactionMock.account.findMany.mockResolvedValue([
      { id: 'asset-id' },
      { id: 'expense-id' },
    ]);

    await expect(
      service.createEntry(
        {
          journalId: 'journal-id',
          description: 'Unbalanced test',
          entryDate: '2026-01-01',
          lines: [
            { accountId: 'expense-id', debit: 10 },
            { accountId: 'asset-id', credit: 9.999 },
          ],
        },
        'user-id',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(transactionMock.journalEntry.create).not.toHaveBeenCalled();
  });

  it('does not post an unbalanced draft entry', async () => {
    transactionMock.journalEntry.findUnique.mockResolvedValue({
      id: 'entry-id',
      status: 'DRAFT',
      lines: [
        { debitMillimes: 10_000, creditMillimes: 0 },
        { debitMillimes: 0, creditMillimes: 9_000 },
      ],
    });

    await expect(
      service.postEntry('entry-id', 'user-id'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prismaMock.journalEntry.updateMany).not.toHaveBeenCalled();
  });

  it('prevents deleting a posted journal entry', async () => {
    transactionMock.journalEntry.findUnique.mockResolvedValue({
      id: 'entry-id',
      status: 'POSTED',
    });

    await expect(service.deleteDraftEntry('entry-id')).rejects.toBeInstanceOf(
      ConflictException,
    );

    expect(transactionMock.journalLine.deleteMany).not.toHaveBeenCalled();
  });
});
