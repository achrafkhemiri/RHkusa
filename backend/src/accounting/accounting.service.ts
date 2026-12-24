import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AccountCategory,
  FinancialMovementType,
  JournalEntryStatus,
  Prisma,
} from '@prisma/client';
import { millimesToTnd, tndToMillimes } from '../common/money';
import {
  CODE_PREFIXES,
  createWithSequentialCode,
  nextAccountCode,
  nextSequentialCode,
} from '../common/sequential-code';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateAccountDto,
  CreateFinancialMovementDto,
  CreateJournalDto,
  CreateJournalEntryDto,
  UpdateAccountDto,
  UpdateJournalDto,
} from './dto/accounting.dto';

/** Premier numéro de chaque classe du plan comptable, par catégorie de compte. */
const ACCOUNT_CLASS_BASE: Record<AccountCategory, number> = {
  EQUITY: 1000,
  LIABILITY: 4000,
  ASSET: 5000,
  EXPENSE: 6000,
  REVENUE: 7000,
};

const accountSelect = {
  id: true,
  code: true,
  name: true,
  category: true,
  isActive: true,
} satisfies Prisma.AccountSelect;

const journalSelect = {
  id: true,
  code: true,
  name: true,
  description: true,
  isActive: true,
} satisfies Prisma.JournalSelect;

const entryInclude = {
  journal: { select: journalSelect },
  createdBy: { select: { id: true, email: true } },
  postedBy: { select: { id: true, email: true } },
  lines: {
    include: { account: { select: accountSelect } },
    orderBy: { position: 'asc' },
  },
} satisfies Prisma.JournalEntryInclude;

const movementInclude = {
  journal: { select: journalSelect },
  debitAccount: { select: accountSelect },
  creditAccount: { select: accountSelect },
  journalEntry: { select: { id: true, status: true, postedAt: true } },
  createdBy: { select: { id: true, email: true } },
} satisfies Prisma.FinancialMovementInclude;

type JournalEntryRecord = Prisma.JournalEntryGetPayload<{
  include: typeof entryInclude;
}>;
type FinancialMovementRecord = Prisma.FinancialMovementGetPayload<{
  include: typeof movementInclude;
}>;

@Injectable()
export class AccountingService {
  constructor(private readonly prisma: PrismaService) {}

  listAccounts() {
    return this.prisma.account.findMany({
      orderBy: { code: 'asc' },
    });
  }

  /** Compte suivant dans la classe de sa catégorie (ex. 5300 → 5301). */
  async createAccount(dto: CreateAccountDto) {
    try {
      return await createWithSequentialCode({
        nextCode: async () =>
          nextAccountCode(
            ACCOUNT_CLASS_BASE[dto.category],
            (
              await this.prisma.account.findMany({ select: { code: true } })
            ).map((account) => account.code),
          ),
        create: (code) =>
          this.prisma.account.create({
            data: {
              code,
              name: this.requiredText(dto.name, 'Account name'),
              category: dto.category,
              description: this.optionalText(dto.description),
            },
          }),
      });
    } catch (error) {
      this.throwForUniqueViolation(error, 'An account with this code exists');
      throw error;
    }
  }

  async updateAccount(id: string, dto: UpdateAccountDto) {
    try {
      return await this.prisma.account.update({
        where: { id },
        data: {
          ...(dto.name !== undefined
            ? { name: this.requiredText(dto.name, 'Account name') }
            : {}),
          ...(dto.description !== undefined
            ? { description: this.optionalText(dto.description) }
            : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
    } catch (error) {
      this.throwForNotFound(error, 'Account not found');
      throw error;
    }
  }

  listJournals() {
    return this.prisma.journal.findMany({
      orderBy: { code: 'asc' },
    });
  }

  async createJournal(dto: CreateJournalDto) {
    const { prefix, width } = CODE_PREFIXES.journal;
    try {
      return await createWithSequentialCode({
        nextCode: async () =>
          nextSequentialCode(
            prefix,
            (
              await this.prisma.journal.findMany({
                where: { code: { startsWith: `${prefix}-` } },
                select: { code: true },
              })
            ).map((journal) => journal.code),
            width,
          ),
        create: (code) =>
          this.prisma.journal.create({
            data: {
              code,
              name: this.requiredText(dto.name, 'Journal name'),
              description: this.optionalText(dto.description),
            },
          }),
      });
    } catch (error) {
      this.throwForUniqueViolation(error, 'A journal with this code exists');
      throw error;
    }
  }

  async updateJournal(id: string, dto: UpdateJournalDto) {
    try {
      return await this.prisma.journal.update({
        where: { id },
        data: {
          ...(dto.name !== undefined
            ? { name: this.requiredText(dto.name, 'Journal name') }
            : {}),
          ...(dto.description !== undefined
            ? { description: this.optionalText(dto.description) }
            : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
    } catch (error) {
      this.throwForNotFound(error, 'Journal not found');
      throw error;
    }
  }

  async listEntries() {
    const entries = await this.prisma.journalEntry.findMany({
      include: entryInclude,
      orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    });
    return entries.map((entry) => this.serializeEntry(entry));
  }

  async createEntry(dto: CreateJournalEntryDto, actorId: string) {
    try {
      const entry = await createWithSequentialCode({
        nextCode: () => this.nextReference('journalEntry'),
        create: (reference) => this.insertEntry(dto, actorId, reference),
      });
      return this.serializeEntry(entry);
    } catch (error) {
      this.throwForUniqueViolation(
        error,
        'This journal already contains the reference',
      );
      throw error;
    }
  }

  /** Référence suivante (ECR-0001 pour une écriture, MVT-0001 pour un mouvement). */
  private async nextReference(
    kind: 'journalEntry' | 'movement',
  ): Promise<string> {
    const { prefix, width } = CODE_PREFIXES[kind];
    const where = { reference: { startsWith: `${prefix}-` } };
    const select = { reference: true } as const;
    const rows =
      kind === 'movement'
        ? await this.prisma.financialMovement.findMany({ where, select })
        : await this.prisma.journalEntry.findMany({ where, select });
    return nextSequentialCode(
      prefix,
      rows.map((row) => row.reference),
      width,
    );
  }

  private insertEntry(
    dto: CreateJournalEntryDto,
    actorId: string,
    reference: string,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      await this.requireActiveJournal(transaction, dto.journalId);
      const lines = await this.normalizeLines(transaction, dto.lines);
      return transaction.journalEntry.create({
        data: {
          journalId: dto.journalId,
          reference,
          description: this.requiredText(dto.description, 'Description'),
          entryDate: this.parseDate(dto.entryDate),
          createdById: actorId,
          lines: { create: lines },
        },
        include: entryInclude,
      });
    });
  }

  async createMovement(dto: CreateFinancialMovementDto, actorId: string) {
    try {
      const movement = await createWithSequentialCode({
        nextCode: () => this.nextReference('movement'),
        create: (reference) =>
          this.prisma.$transaction(async (transaction) => {
            await this.requireActiveJournal(transaction, dto.journalId);
            if (dto.debitAccountId === dto.creditAccountId) {
              throw new BadRequestException(
                'Debit and credit accounts must be different',
              );
            }
            const accounts = await transaction.account.findMany({
              where: {
                id: { in: [dto.debitAccountId, dto.creditAccountId] },
                isActive: true,
              },
              select: accountSelect,
            });
            const debitAccount = accounts.find(
              ({ id }) => id === dto.debitAccountId,
            );
            const creditAccount = accounts.find(
              ({ id }) => id === dto.creditAccountId,
            );
            if (!debitAccount || !creditAccount) {
              throw new BadRequestException(
                'Select two active accounts for this movement',
              );
            }
            this.validateMovementAccounts(
              dto.type,
              debitAccount.category,
              creditAccount.category,
            );
            const amountMillimes = tndToMillimes(dto.amount);
            const description = this.requiredText(
              dto.description,
              'Description',
            );
            const entry = await transaction.journalEntry.create({
              data: {
                journalId: dto.journalId,
                reference,
                description,
                entryDate: this.parseDate(dto.transactionDate),
                createdById: actorId,
                lines: {
                  create: [
                    {
                      accountId: dto.debitAccountId,
                      description,
                      debitMillimes: amountMillimes,
                      position: 0,
                    },
                    {
                      accountId: dto.creditAccountId,
                      description,
                      creditMillimes: amountMillimes,
                      position: 1,
                    },
                  ],
                },
              },
            });
            return transaction.financialMovement.create({
              data: {
                type: dto.type,
                reference,
                description,
                counterparty: this.optionalText(dto.counterparty),
                transactionDate: this.parseDate(dto.transactionDate),
                amountMillimes,
                journalId: dto.journalId,
                debitAccountId: dto.debitAccountId,
                creditAccountId: dto.creditAccountId,
                journalEntryId: entry.id,
                createdById: actorId,
              },
              include: movementInclude,
            });
          }),
      });
      return this.serializeMovement(movement);
    } catch (error) {
      this.throwForUniqueViolation(
        error,
        'A movement or journal entry with this reference already exists',
      );
      throw error;
    }
  }

  async listMovements() {
    const movements = await this.prisma.financialMovement.findMany({
      include: movementInclude,
      orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    });
    return movements.map((movement) => this.serializeMovement(movement));
  }

  async postEntry(entryId: string, actorId: string) {
    await this.prisma.$transaction(async (transaction) => {
      const entry = await transaction.journalEntry.findUnique({
        where: { id: entryId },
        include: { lines: true },
      });
      if (!entry) {
        throw new NotFoundException('Journal entry not found');
      }
      if (entry.status !== JournalEntryStatus.DRAFT) {
        throw new ConflictException('Only draft entries can be posted');
      }
      this.assertBalanced(entry.lines);
      const updated = await transaction.journalEntry.updateMany({
        where: { id: entryId, status: JournalEntryStatus.DRAFT },
        data: {
          status: JournalEntryStatus.POSTED,
          postedById: actorId,
          postedAt: new Date(),
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException('This journal entry was already posted');
      }
    });
    return this.getEntry(entryId);
  }

  async deleteDraftEntry(entryId: string) {
    await this.prisma.$transaction(async (transaction) => {
      const entry = await transaction.journalEntry.findUnique({
        where: { id: entryId },
      });
      if (!entry) {
        throw new NotFoundException('Journal entry not found');
      }
      if (entry.status !== JournalEntryStatus.DRAFT) {
        throw new ConflictException('Posted entries cannot be deleted');
      }
      await transaction.financialMovement.deleteMany({
        where: { journalEntryId: entryId },
      });
      await transaction.journalLine.deleteMany({ where: { entryId } });
      await transaction.journalEntry.delete({ where: { id: entryId } });
    });
    return { id: entryId, deleted: true };
  }

  private async getEntry(entryId: string) {
    const entry = await this.prisma.journalEntry.findUnique({
      where: { id: entryId },
      include: entryInclude,
    });
    if (!entry) {
      throw new NotFoundException('Journal entry not found');
    }
    return this.serializeEntry(entry);
  }

  private async requireActiveJournal(
    transaction: Prisma.TransactionClient,
    journalId: string,
  ): Promise<void> {
    const journal = await transaction.journal.findUnique({
      where: { id: journalId },
      select: { id: true, isActive: true },
    });
    if (!journal) {
      throw new NotFoundException('Journal not found');
    }
    if (!journal.isActive) {
      throw new BadRequestException('The selected journal is inactive');
    }
  }

  private async normalizeLines(
    transaction: Prisma.TransactionClient,
    input: CreateJournalEntryDto['lines'],
  ) {
    if (input.length < 2 || input.length > 100) {
      throw new BadRequestException('Journal entries require 2 to 100 lines');
    }
    const ids = [...new Set(input.map(({ accountId }) => accountId))];
    const accounts = await transaction.account.findMany({
      where: { id: { in: ids }, isActive: true },
      select: { id: true },
    });
    if (accounts.length !== ids.length) {
      throw new BadRequestException(
        'Every journal line must use an active account',
      );
    }

    const lines = input.map((line, position) => {
      const debitMillimes = tndToMillimes(line.debit ?? 0, true);
      const creditMillimes = tndToMillimes(line.credit ?? 0, true);
      if (
        (debitMillimes === 0 && creditMillimes === 0) ||
        (debitMillimes > 0 && creditMillimes > 0)
      ) {
        throw new BadRequestException(
          'Each line must contain either a debit or a credit amount',
        );
      }
      return {
        accountId: line.accountId,
        description: this.optionalText(line.description),
        debitMillimes,
        creditMillimes,
        position,
      };
    });
    this.assertBalanced(lines);
    return lines;
  }

  private assertBalanced(
    lines: Array<{ debitMillimes: number; creditMillimes: number }>,
  ): void {
    const debit = lines.reduce((total, line) => total + line.debitMillimes, 0);
    const credit = lines.reduce(
      (total, line) => total + line.creditMillimes,
      0,
    );
    if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit)) {
      throw new BadRequestException(
        'Journal totals exceed the supported range',
      );
    }
    if (debit < 1 || debit !== credit) {
      throw new BadRequestException(
        'Journal entry debits and credits must be equal and greater than zero',
      );
    }
  }

  private validateMovementAccounts(
    type: FinancialMovementType,
    debitCategory: AccountCategory,
    creditCategory: AccountCategory,
  ): void {
    if (
      type === FinancialMovementType.EXPENSE &&
      (debitCategory !== AccountCategory.EXPENSE ||
        (creditCategory !== AccountCategory.ASSET &&
          creditCategory !== AccountCategory.LIABILITY))
    ) {
      throw new BadRequestException(
        'An expense must debit an expense account and credit an asset or liability account',
      );
    }
    if (
      type === FinancialMovementType.REVENUE &&
      (debitCategory !== AccountCategory.ASSET ||
        creditCategory !== AccountCategory.REVENUE)
    ) {
      throw new BadRequestException(
        'A revenue must debit an asset account and credit a revenue account',
      );
    }
  }

  private serializeEntry(entry: JournalEntryRecord) {
    return {
      id: entry.id,
      reference: entry.reference,
      description: entry.description,
      entryDate: entry.entryDate,
      status: entry.status,
      createdAt: entry.createdAt,
      postedAt: entry.postedAt,
      journal: entry.journal,
      createdBy: entry.createdBy,
      postedBy: entry.postedBy,
      debitTotal: millimesToTnd(
        entry.lines.reduce((total, line) => total + line.debitMillimes, 0),
      ),
      creditTotal: millimesToTnd(
        entry.lines.reduce((total, line) => total + line.creditMillimes, 0),
      ),
      lines: entry.lines.map((line) => ({
        id: line.id,
        account: line.account,
        description: line.description,
        debit: millimesToTnd(line.debitMillimes),
        credit: millimesToTnd(line.creditMillimes),
        position: line.position,
      })),
    };
  }

  private serializeMovement(movement: FinancialMovementRecord) {
    return {
      id: movement.id,
      type: movement.type,
      reference: movement.reference,
      description: movement.description,
      counterparty: movement.counterparty,
      transactionDate: movement.transactionDate,
      amount: millimesToTnd(movement.amountMillimes),
      journal: movement.journal,
      debitAccount: movement.debitAccount,
      creditAccount: movement.creditAccount,
      journalEntry: movement.journalEntry,
      createdBy: movement.createdBy,
      createdAt: movement.createdAt,
    };
  }

  private parseDate(value: string): Date {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Invalid date');
    }
    return date;
  }

  private requiredText(value: string, field: string): string {
    const text = value.trim();
    if (!text) {
      throw new BadRequestException(`${field} must not be empty`);
    }
    return text;
  }

  private optionalText(value?: string | null): string | null {
    return value?.trim() || null;
  }

  private throwForUniqueViolation(error: unknown, message: string): void {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new ConflictException(message);
    }
  }

  private throwForNotFound(error: unknown, message: string): void {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2025'
    ) {
      throw new NotFoundException(message);
    }
  }
}
