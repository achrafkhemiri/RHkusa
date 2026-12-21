import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateCertificateTemplateDto,
  GenerateCertificateDto,
  UpdateCertificateTemplateDto,
} from './dto/certificate.dto';

const certificateVariables = [
  { key: 'employee.firstName', label: 'Prénom de l’employé' },
  { key: 'employee.lastName', label: 'Nom de l’employé' },
  { key: 'employee.fullName', label: 'Nom complet' },
  { key: 'employee.employeeNumber', label: 'Matricule' },
  { key: 'employee.email', label: 'Email professionnel' },
  { key: 'employee.phone', label: 'Téléphone professionnel' },
  { key: 'employee.hiredAt', label: 'Date d’embauche' },
  { key: 'employee.position', label: 'Intitulé du poste' },
  { key: 'employee.cin', label: 'Numéro de CIN' },
  { key: 'employee.contractType', label: 'Type de contrat' },
  { key: 'employee.monthlyGrossSalary', label: 'Salaire mensuel brut' },
  { key: 'contract.startDate', label: 'Début du dernier contrat' },
  { key: 'contract.endDate', label: 'Fin du dernier contrat' },
  { key: 'organization.company', label: 'Entreprise' },
  { key: 'organization.companyAddress', label: 'Adresse de l’entreprise' },
  { key: 'organization.branch', label: 'Branche' },
  { key: 'organization.department', label: 'Département' },
  { key: 'certificate.issueDate', label: 'Date de délivrance' },
  { key: 'certificate.reason', label: 'Motif de la demande' },
] as const;

const variableKeys = new Set<string>(
  certificateVariables.map(({ key }) => key),
);
const placeholderPattern = /\{\{\s*([\w.]+)\s*\}\}/g;

@Injectable()
export class CertificatesService {
  constructor(private readonly prisma: PrismaService) {}

  listVariables() {
    return certificateVariables;
  }

  listTemplates(includeInactive: boolean) {
    return this.prisma.certificateTemplate.findMany({
      where: includeInactive ? undefined : { isActive: true },
      orderBy: [{ name: 'asc' }],
    });
  }

  async createTemplate(dto: CreateCertificateTemplateDto, actorId: string) {
    this.validateBody(dto.body);
    try {
      return await this.prisma.certificateTemplate.create({
        data: {
          code: dto.code.trim(),
          name: dto.name.trim(),
          description: dto.description?.trim() || null,
          body: dto.body.trim(),
          createdById: actorId,
          updatedById: actorId,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A certificate template with this code already exists',
        );
      }
      throw error;
    }
  }

  async updateTemplate(
    id: string,
    dto: UpdateCertificateTemplateDto,
    actorId: string,
  ) {
    if (dto.body !== undefined) {
      this.validateBody(dto.body);
    }
    try {
      return await this.prisma.certificateTemplate.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description.trim() || null }
            : {}),
          ...(dto.body !== undefined ? { body: dto.body.trim() } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          updatedById: actorId,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException('Certificate template not found');
      }
      throw error;
    }
  }

  async deleteTemplate(id: string) {
    const requests = await this.prisma.certificateRequest.count({
      where: { templateId: id },
    });
    if (requests > 0) {
      throw new ConflictException(
        'Ce type d’attestation a déjà été demandé : désactivez-le plutôt que de le supprimer.',
      );
    }
    try {
      return await this.prisma.certificateTemplate.delete({ where: { id } });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException('Certificate template not found');
      }
      throw error;
    }
  }

  /** allowInactive : PDF d'une demande déjà approuvée, même si le modèle a été désactivé depuis. */
  async generate(
    dto: GenerateCertificateDto,
    options: { allowInactive?: boolean; reason?: string | null } = {},
  ) {
    const template = await this.prisma.certificateTemplate.findUnique({
      where: { id: dto.templateId },
    });
    if (!template || (!template.isActive && !options.allowInactive)) {
      throw new NotFoundException('Active certificate template not found');
    }
    this.validateBody(template.body);
    const employee = await this.prisma.employee.findUnique({
      where: { id: dto.employeeId },
      include: {
        company: true,
        branch: true,
        department: true,
        contractType: { select: { label: true } },
        contracts: { orderBy: { startDate: 'desc' }, take: 1 },
        salarySettings: {
          where: { effectiveFrom: { lte: new Date() } },
          orderBy: { effectiveFrom: 'desc' },
          take: 1,
        },
        // Le poste de l'employé est son rôle.
        user: {
          select: { roles: { select: { role: { select: { name: true } } } } },
        },
      },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    const issuedAt = new Date();
    const issueDate = this.formatDate(issuedAt);
    const values: Record<string, string> = {
      'employee.firstName': employee.firstName,
      'employee.lastName': employee.lastName,
      'employee.fullName': `${employee.firstName} ${employee.lastName}`,
      'employee.employeeNumber': employee.employeeNumber,
      'employee.email': employee.email ?? '—',
      'employee.phone': employee.phone ?? '—',
      'employee.hiredAt': employee.hiredAt
        ? this.formatDate(employee.hiredAt)
        : '—',
      'employee.position':
        employee.user?.roles.map(({ role }) => role.name).join(', ') || '—',
      'employee.cin': employee.cin ?? '—',
      'employee.contractType':
        employee.contractType?.label ??
        employee.contracts[0]?.contractType ??
        '—',
      'employee.monthlyGrossSalary': employee.salarySettings[0]
        ? this.formatMillimes(
            employee.salarySettings[0].monthlyGrossSalaryMillimes,
          )
        : '—',
      'contract.startDate': employee.contracts[0]
        ? this.formatDate(employee.contracts[0].startDate)
        : employee.hiredAt
          ? this.formatDate(employee.hiredAt)
          : '—',
      'contract.endDate': employee.contracts[0]?.endDate
        ? this.formatDate(employee.contracts[0].endDate)
        : 'ce jour',
      'organization.company': employee.company?.name ?? '—',
      'organization.companyAddress': employee.company?.address ?? '—',
      'organization.branch': employee.branch?.name ?? '—',
      'organization.department': employee.department?.name ?? '—',
      'certificate.issueDate': issueDate,
      'certificate.reason': options.reason?.trim() || '—',
    };
    const body = template.body.replace(
      placeholderPattern,
      (_match, key: keyof typeof values) => values[key],
    );
    const buffer = await this.renderPdf(template.name, body);
    return {
      buffer,
      filename: `attestation-${employee.employeeNumber}-${issuedAt
        .toISOString()
        .slice(0, 10)}.pdf`,
    };
  }

  private validateBody(body: string): void {
    const placeholders = [...body.matchAll(placeholderPattern)];
    for (const [, key] of placeholders) {
      if (!variableKeys.has(key)) {
        throw new BadRequestException(`Unknown certificate variable: ${key}`);
      }
    }
    const remaining = body.replace(placeholderPattern, '');
    if (remaining.includes('{{') || remaining.includes('}}')) {
      throw new BadRequestException(
        'Certificate variables must use {{variable.name}} format',
      );
    }
    if (!body.trim()) {
      throw new BadRequestException(
        'Certificate template content cannot be empty',
      );
    }
  }

  /** 1234500 millimes → « 1 234,500 TND ». */
  private formatMillimes(value: number): string {
    return `${new Intl.NumberFormat('fr-FR', {
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    }).format(value / 1000)} TND`;
  }

  private formatDate(value: Date): string {
    return new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'long',
      timeZone: 'UTC',
    }).format(value);
  }

  private renderPdf(title: string, body: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const document = new PDFDocument({
        size: 'A4',
        margin: 64,
        info: { Title: title, Subject: 'Attestation RH' },
      });
      const chunks: Buffer[] = [];
      document.on('data', (chunk: Buffer) => chunks.push(chunk));
      document.on('error', reject);
      document.on('end', () => resolve(Buffer.concat(chunks)));
      document
        .font('Helvetica-Bold')
        .fontSize(18)
        .text(title.toLocaleUpperCase('fr-FR'), { align: 'center' });
      document.moveDown(2);
      document
        .font('Helvetica')
        .fontSize(12)
        .text(body, { align: 'justify', lineGap: 7 });
      document.end();
    });
  }
}
