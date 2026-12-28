import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { WorkScheduleDto } from './dto/configuration.dto';
import { WorkCalendarService } from './work-calendar.service';

function schedule(overrides: Partial<WorkScheduleDto> = {}): WorkScheduleDto {
  return {
    name: 'Horaire d’été',
    isStandard: false,
    startDate: '2026-07-01',
    endDate: '2026-08-31',
    workingDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
    startTime: '07:00',
    endTime: '14:00',
    hasDoubleSession: false,
    ...overrides,
  };
}

describe('WorkCalendarService — plan d’horaire', () => {
  const tx = {
    workSchedule: {
      create: jest.fn(({ data }: { data: object }) =>
        Promise.resolve({ id: 'schedule-id', ...data }),
      ),
      updateMany: jest.fn(),
    },
    employee: { updateMany: jest.fn() },
  };
  const prisma = {
    $transaction: jest.fn(
      (callback: ((client: typeof tx) => unknown) | unknown[]) =>
        Array.isArray(callback) ? Promise.all(callback) : callback(tx),
    ),
    company: { findUnique: jest.fn() },
    employee: { findMany: jest.fn(), updateMany: jest.fn() },
    workSchedule: { findUnique: jest.fn(), delete: jest.fn() },
  };
  const service = new WorkCalendarService(prisma as unknown as PrismaService);

  beforeEach(() => jest.clearAllMocks());

  it('refuse un horaire spécial sans dates', async () => {
    await expect(
      service.createSchedule(schedule({ startDate: null, endDate: null })),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuse une double séance dont le matin déborde sur l’après-midi', async () => {
    await expect(
      service.createSchedule(
        schedule({
          hasDoubleSession: true,
          startTime: '08:00',
          endTime: '13:30',
          afternoonStartTime: '13:00',
          afternoonEndTime: '17:00',
        }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuse un horaire particulier sur un jour non travaillé', async () => {
    await expect(
      service.createSchedule(
        schedule({
          dayOverrides: [
            {
              day: 'SATURDAY',
              startTime: '08:00',
              endTime: '12:00',
              hasDoubleSession: false,
            },
          ],
        }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('désactive l’ancien horaire standard quand on en active un nouveau', async () => {
    await service.createSchedule(
      schedule({ isStandard: true, startDate: null, endDate: null }),
    );
    // Horaire général : seuls les autres horaires standards généraux sont désactivés.
    expect(tx.workSchedule.updateMany).toHaveBeenCalledWith({
      where: {
        isStandard: true,
        isActive: true,
        OR: [{ companyId: null }, { companyId: { isSet: false } }],
      },
      data: { isActive: false },
    });
    expect(tx.workSchedule.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        isStandard: true,
        startDate: null,
        priority: 0,
      }) as object,
    });
  });

  it('enregistre le régime 40 h quand la semaine fait 40 h', async () => {
    await service.createSchedule(
      schedule({
        regime: 'REGIME_40H',
        startTime: '08:00',
        endTime: '12:00',
        hasDoubleSession: true,
        afternoonStartTime: '13:00',
        afternoonEndTime: '17:00',
      }),
    );
    expect(tx.workSchedule.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ regime: 'REGIME_40H' }) as object,
    });
  });

  it('refuse une semaine qui dépasse le plafond du régime', async () => {
    // 6 jours × 8 h = 48 h : trop pour le régime 40 h.
    await expect(
      service.createSchedule(
        schedule({
          regime: 'REGIME_40H',
          workingDays: [
            'MONDAY',
            'TUESDAY',
            'WEDNESDAY',
            'THURSDAY',
            'FRIDAY',
            'SATURDAY',
          ],
          startTime: '08:00',
          endTime: '12:00',
          hasDoubleSession: true,
          afternoonStartTime: '14:00',
          afternoonEndTime: '18:00',
        }),
      ),
    ).rejects.toThrow('dépasse 40 h');
    expect(tx.workSchedule.create).not.toHaveBeenCalled();
  });

  describe('horaire spécifique', () => {
    const specific = (overrides: Partial<WorkScheduleDto> = {}) =>
      schedule({
        name: 'Repos le jeudi',
        companyId: '11111111-1111-4111-8111-111111111111',
        isSpecific: true,
        startDate: null,
        endDate: null,
        workingDays: [
          'MONDAY',
          'TUESDAY',
          'WEDNESDAY',
          'FRIDAY',
          'SATURDAY',
          'SUNDAY',
        ],
        startTime: '08:00',
        endTime: '14:00',
        employeeIds: ['e1', 'e2'],
        priority: 5,
        ...overrides,
      });

    beforeEach(() => {
      prisma.company.findUnique.mockResolvedValue({ id: 'company' });
    });

    it('se crée sans dates ni priorité et prend ses employés à leur ancien horaire', async () => {
      prisma.employee.findMany.mockResolvedValue([
        {
          id: 'e1',
          firstName: 'Ali',
          lastName: 'Demo',
          companyId: '11111111-1111-4111-8111-111111111111',
        },
        {
          id: 'e2',
          firstName: 'Bea',
          lastName: 'Demo',
          companyId: null,
          department: { companyId: '11111111-1111-4111-8111-111111111111' },
        },
      ]);

      await service.createSchedule(specific());

      expect(tx.workSchedule.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          isSpecific: true,
          isStandard: false,
          startDate: null,
          endDate: null,
          priority: 0,
        }) as unknown,
      });
      expect(tx.employee.updateMany).toHaveBeenCalledWith({
        where: { workScheduleId: 'schedule-id', id: { notIn: ['e1', 'e2'] } },
        data: { workScheduleId: null },
      });
      expect(tx.employee.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['e1', 'e2'] } },
        data: { workScheduleId: 'schedule-id' },
      });
      // Il ne désactive pas l'horaire standard de l'entreprise.
      expect(tx.workSchedule.updateMany).not.toHaveBeenCalled();
    });

    it('refuse un employé d’une autre entreprise', async () => {
      prisma.employee.findMany.mockResolvedValue([
        {
          id: 'e1',
          firstName: 'Ali',
          lastName: 'Demo',
          companyId: '11111111-1111-4111-8111-111111111111',
        },
        { id: 'e2', firstName: 'Bea', lastName: 'Autre', companyId: 'other' },
      ]);
      await expect(service.createSchedule(specific())).rejects.toThrow(
        'Bea Autre',
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuse un horaire à la fois standard et spécifique', async () => {
      await expect(
        service.createSchedule(specific({ isStandard: true })),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rend à ses employés l’horaire de leur entreprise quand il est supprimé', async () => {
      prisma.workSchedule.findUnique.mockResolvedValue({ id: 'schedule-id' });
      await service.deleteSchedule('schedule-id');
      expect(prisma.employee.updateMany).toHaveBeenCalledWith({
        where: { workScheduleId: 'schedule-id' },
        data: { workScheduleId: null },
      });
      expect(prisma.workSchedule.delete).toHaveBeenCalledWith({
        where: { id: 'schedule-id' },
      });
    });
  });

  it('refuse un temps partiel à 40 h ou plus', async () => {
    await expect(
      service.createSchedule(
        schedule({
          regime: 'PART_TIME',
          startTime: '08:00',
          endTime: '16:00',
        }),
      ),
    ).rejects.toThrow('inférieure à 40 h');
  });
});
