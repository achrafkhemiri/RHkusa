import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateCertificateTemplateDto,
  GenerateCertificateDto,
} from './dto/certificate.dto';
import { CertificatesService } from './certificates.service';

describe('CertificatesService', () => {
  let service: CertificatesService;
  const prismaMock = {
    certificateTemplate: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      findMany: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
    },
    certificateIssue: {
      findFirst: jest.fn(),
      create: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CertificatesService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();
    service = module.get(CertificatesService);
  });

  it('rejects template variables outside the published whitelist', async () => {
    const dto: CreateCertificateTemplateDto = {
      name: 'Modèle invalide',
      body: 'Donnée interdite : {{employee.passwordHash}}.',
    };

    await expect(
      service.createTemplate(dto, 'hr-user-id'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prismaMock.certificateTemplate.create).not.toHaveBeenCalled();
  });

  it('generates a valid PDF for an employee and an active template', async () => {
    prismaMock.certificateTemplate.findUnique.mockResolvedValue({
      id: 'template-id',
      name: 'Attestation de travail',
      body: 'Nous attestons que {{employee.fullName}} travaille dans {{organization.company}}.',
      isActive: true,
    });
    prismaMock.employee.findUnique.mockResolvedValue({
      id: 'employee-id',
      employeeNumber: 'EMP-001',
      firstName: 'Amine',
      lastName: 'Exemple',
      email: null,
      phone: null,
      hiredAt: new Date('2024-01-01T00:00:00.000Z'),
      company: { name: 'Entreprise Exemple', address: '12 rue Exemple' },
      branch: { name: 'Agence Paris' },
      department: { name: 'Ressources humaines' },
      user: { roles: [{ role: { name: 'Gestionnaire RH' } }] },
      cin: null,
      contractType: { label: 'CDI' },
      contracts: [],
      salarySettings: [{ monthlyGrossSalaryMillimes: 1850000 }],
    });
    const dto: GenerateCertificateDto = {
      templateId: 'template-id',
      employeeId: 'employee-id',
    };

    prismaMock.certificateIssue.findFirst.mockResolvedValue({ sequence: 6 });
    prismaMock.certificateIssue.create.mockImplementation(
      ({ data }: { data: { reference: string } }) =>
        Promise.resolve({ reference: data.reference, createdAt: new Date() }),
    );

    const result = await service.generate(dto);

    expect(result.buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(result.filename).toMatch(
      /^attestation-EMP-001-\d{4}-\d{2}-\d{2}\.pdf$/,
    );
  });
});
