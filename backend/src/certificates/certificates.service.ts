import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import PDFDocument from 'pdfkit';
import { PrismaService } from '../prisma/prisma.service';
import {
  CODE_PREFIXES,
  createWithSequentialCode,
  nextSequentialCode,
} from '../common/sequential-code';
import {
  CreateCertificateTemplateDto,
  GenerateCertificateDto,
  UpdateCertificateTemplateDto,
} from './dto/certificate.dto';

/** Variables insérables dans un modèle, groupées pour l'écran de rédaction. */
const certificateVariables = [
  // Identité
  {
    key: 'employee.civility',
    label: 'Civilité (Monsieur / Madame)',
    group: 'Identité',
  },
  {
    key: 'employee.firstName',
    label: 'Prénom de l’employé',
    group: 'Identité',
  },
  { key: 'employee.lastName', label: 'Nom de l’employé', group: 'Identité' },
  { key: 'employee.fullName', label: 'Nom complet', group: 'Identité' },
  { key: 'employee.gender', label: 'Sexe', group: 'Identité' },
  { key: 'employee.birthDate', label: 'Date de naissance', group: 'Identité' },
  { key: 'employee.birthPlace', label: 'Lieu de naissance', group: 'Identité' },
  { key: 'employee.nationality', label: 'Nationalité', group: 'Identité' },
  {
    key: 'employee.maritalStatus',
    label: 'Situation familiale',
    group: 'Identité',
  },
  {
    key: 'employee.childrenCount',
    label: 'Nombre d’enfants',
    group: 'Identité',
  },
  { key: 'employee.address', label: 'Adresse', group: 'Identité' },
  { key: 'employee.email', label: 'Email professionnel', group: 'Identité' },
  {
    key: 'employee.phone',
    label: 'Téléphone professionnel',
    group: 'Identité',
  },
  // Pièces d'identité
  { key: 'employee.cin', label: 'Numéro de CIN', group: 'Pièces d’identité' },
  {
    key: 'employee.cinIssuedAt',
    label: 'CIN délivrée le',
    group: 'Pièces d’identité',
  },
  {
    key: 'employee.cinIssuedPlace',
    label: 'CIN délivrée à',
    group: 'Pièces d’identité',
  },
  {
    key: 'employee.passportNumber',
    label: 'Numéro de passeport',
    group: 'Pièces d’identité',
  },
  {
    key: 'employee.passportExpiresAt',
    label: 'Passeport valable jusqu’au',
    group: 'Pièces d’identité',
  },
  // Formation
  { key: 'employee.degreeLevel', label: 'Niveau d’études', group: 'Formation' },
  {
    key: 'employee.degreeName',
    label: 'Diplôme (spécialité)',
    group: 'Formation',
  },
  { key: 'employee.institution', label: 'Établissement', group: 'Formation' },
  {
    key: 'employee.skillDomain',
    label: 'Domaine de compétences',
    group: 'Formation',
  },
  // Poste
  { key: 'employee.employeeNumber', label: 'Matricule', group: 'Poste' },
  { key: 'employee.position', label: 'Intitulé du poste', group: 'Poste' },
  {
    key: 'employee.specialties',
    label: 'Spécialités du poste',
    group: 'Poste',
  },
  { key: 'employee.experience', label: 'Expérience', group: 'Poste' },
  { key: 'employee.hiredAt', label: 'Date d’embauche', group: 'Poste' },
  { key: 'employee.contractType', label: 'Type de contrat', group: 'Poste' },
  {
    key: 'employee.monthlyGrossSalary',
    label: 'Salaire mensuel brut',
    group: 'Poste',
  },
  { key: 'employee.cnssNumber', label: 'Numéro CNSS', group: 'Poste' },
  { key: 'employee.rib', label: 'RIB bancaire', group: 'Poste' },
  {
    key: 'contract.startDate',
    label: 'Début du dernier contrat',
    group: 'Poste',
  },
  { key: 'contract.endDate', label: 'Fin du dernier contrat', group: 'Poste' },
  // Organisation
  { key: 'organization.company', label: 'Entreprise', group: 'Organisation' },
  {
    key: 'organization.companyAddress',
    label: 'Adresse de l’entreprise',
    group: 'Organisation',
  },
  {
    key: 'organization.companyTaxId',
    label: 'Matricule fiscal de l’entreprise',
    group: 'Organisation',
  },
  {
    key: 'organization.companyPhone',
    label: 'Téléphone de l’entreprise',
    group: 'Organisation',
  },
  { key: 'organization.branch', label: 'Branche', group: 'Organisation' },
  {
    key: 'organization.department',
    label: 'Département',
    group: 'Organisation',
  },
  { key: 'organization.team', label: 'Équipe', group: 'Organisation' },
  // Attestation
  {
    key: 'certificate.issueDate',
    label: 'Date de délivrance',
    group: 'Attestation',
  },
  {
    key: 'certificate.reason',
    label: 'Motif de la demande',
    group: 'Attestation',
  },
  {
    key: 'certificate.number',
    label: 'Numéro d’ordre',
    group: 'Attestation',
  },
] as const;

const GENDER_LABELS: Record<string, string> = {
  MALE: 'Masculin',
  FEMALE: 'Féminin',
};
const MARITAL_LABELS: Record<string, string> = {
  SINGLE: 'Célibataire',
  MARRIED: 'Marié(e)',
  DIVORCED: 'Divorcé(e)',
  WIDOWED: 'Veuf / veuve',
};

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
      orderBy: { createdAt: 'desc' },
    });
  }

  async createTemplate(dto: CreateCertificateTemplateDto, actorId: string) {
    this.validateBody(dto.body);
    const { prefix, width } = CODE_PREFIXES.certificateTemplate;
    try {
      return await createWithSequentialCode({
        nextCode: async () =>
          nextSequentialCode(
            prefix,
            (
              await this.prisma.certificateTemplate.findMany({
                where: { code: { startsWith: `${prefix}-` } },
                select: { code: true },
              })
            ).map((template) => template.code),
            width,
          ),
        create: (code) =>
          this.prisma.certificateTemplate.create({
            data: {
              code,
              name: dto.name.trim(),
              description: dto.description?.trim() || null,
              body: dto.body.trim(),
              createdById: actorId,
              updatedById: actorId,
            },
          }),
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
    options: {
      allowInactive?: boolean;
      reason?: string | null;
      /** Demande d'origine : son numéro d'ordre est réutilisé à chaque téléchargement. */
      requestId?: string;
    } = {},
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
        team: { select: { name: true } },
        contractType: { select: { label: true } },
        experience: { select: { label: true } },
        degreeLevel: { select: { label: true } },
        degreeName: { select: { label: true } },
        institution: { select: { label: true } },
        skillDomain: { select: { label: true } },
        qualification: { select: { label: true } },
        qualificationLinks: {
          select: { qualification: { select: { label: true } } },
        },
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

    const issue = await this.issueNumber(
      template.id,
      employee.id,
      options.requestId,
    );
    const issuedAt = issue.createdAt;
    const issueDate = this.formatDate(issuedAt);
    const date = (value?: Date | null) =>
      value ? this.formatDate(value) : '—';
    const specialties =
      (employee.qualificationLinks ?? [])
        .map((link) => link.qualification.label)
        .join(', ') ||
      employee.qualification?.label ||
      '—';
    const values: Record<string, string> = {
      'employee.civility':
        employee.gender === 'FEMALE'
          ? 'Madame'
          : employee.gender === 'MALE'
            ? 'Monsieur'
            : 'Monsieur / Madame',
      'employee.gender': employee.gender
        ? (GENDER_LABELS[employee.gender] ?? '—')
        : '—',
      'employee.birthDate': date(employee.birthDate),
      'employee.birthPlace': employee.birthPlace ?? '—',
      'employee.nationality': employee.nationality ?? '—',
      'employee.maritalStatus': employee.maritalStatus
        ? (MARITAL_LABELS[employee.maritalStatus] ?? '—')
        : '—',
      'employee.childrenCount':
        employee.childrenCount != null ? String(employee.childrenCount) : '—',
      'employee.address': employee.address ?? '—',
      'employee.cinIssuedAt': date(employee.cinIssuedAt),
      'employee.cinIssuedPlace': employee.cinIssuedPlace ?? '—',
      'employee.passportNumber': employee.passportNumber ?? '—',
      'employee.passportExpiresAt': date(employee.passportExpiresAt),
      'employee.degreeLevel': employee.degreeLevel?.label ?? '—',
      'employee.degreeName': employee.degreeName?.label ?? '—',
      'employee.institution': employee.institution?.label ?? '—',
      'employee.skillDomain': employee.skillDomain?.label ?? '—',
      'employee.specialties': specialties,
      'employee.experience': employee.experience?.label ?? '—',
      'employee.cnssNumber': employee.cnssNumber ?? '—',
      'employee.rib': employee.rib ?? '—',
      'organization.companyTaxId': employee.company?.taxId ?? '—',
      'organization.companyPhone': employee.company?.phone ?? '—',
      'organization.team': employee.team?.name ?? '—',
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
      'certificate.number': issue.reference,
    };
    const body = template.body.replace(
      placeholderPattern,
      (_match, key: keyof typeof values) => values[key],
    );
    const buffer = await this.renderPdf(template.name, body, {
      name: employee.company?.name ?? null,
      address: employee.company?.address ?? null,
      phone: employee.company?.phone ?? null,
      taxId: employee.company?.taxId ?? null,
      logo: await this.companyLogo(employee.company),
      issuedAt,
      reference: issue.reference,
    });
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

  /**
   * Numéro d'ordre de l'attestation (2026/0001), incrémental et remis à 1 chaque année.
   * Pour une demande, le numéro attribué au premier téléchargement est réutilisé.
   */
  private async issueNumber(
    templateId: string,
    employeeId: string,
    requestId?: string,
  ): Promise<{ reference: string; createdAt: Date }> {
    if (requestId) {
      const existing = await this.prisma.certificateIssue.findFirst({
        where: { requestId },
        orderBy: { createdAt: 'asc' },
      });
      if (existing) return existing;
    }
    const year = new Date().getFullYear();
    return createWithSequentialCode({
      nextCode: async () => {
        const last = await this.prisma.certificateIssue.findFirst({
          where: { year },
          orderBy: { sequence: 'desc' },
          select: { sequence: true },
        });
        return String((last?.sequence ?? 0) + 1);
      },
      create: (code) =>
        this.prisma.certificateIssue.create({
          data: {
            year,
            sequence: Number(code),
            reference: `${year}/${code.padStart(4, '0')}`,
            templateId,
            employeeId,
            requestId: requestId ?? null,
          },
        }),
    });
  }

  /** Logo de l'entreprise pour l'en-tête ; PDFKit ne lit que le PNG et le JPEG (sinon : initiales). */
  private async companyLogo(
    company?: {
      logoStorageKey?: string | null;
      logoMimeType?: string | null;
    } | null,
  ): Promise<Buffer | null> {
    if (
      !company?.logoStorageKey ||
      !['image/png', 'image/jpeg'].includes(company.logoMimeType ?? '')
    ) {
      return null;
    }
    try {
      return await readFile(
        join(
          process.cwd(),
          'storage',
          'company-logos',
          basename(company.logoStorageKey),
        ),
      );
    } catch {
      return null;
    }
  }

  /**
   * Mise en page d'une lettre d'entreprise : logo en haut à gauche, « Ville le jj/mm/aaaa »
   * et numéro d'ordre à droite, titre centré, texte justifié, « Signature » à droite (place du cachet),
   * et pied de page d'une ligne sous un trait : nom, téléphone, adresse, matricule fiscal.
   */
  private renderPdf(
    title: string,
    body: string,
    company: CertificateLetterhead,
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const ink = '#111111';
      const left = 64;
      const footerHeight = 60;
      const document = new PDFDocument({
        size: 'A4',
        margins: { top: 48, left, right: left, bottom: footerHeight + 30 },
        bufferPages: true,
        info: {
          Title: title,
          Subject: 'Attestation RH',
          ...(company.name ? { Author: company.name } : {}),
        },
      });
      const chunks: Buffer[] = [];
      document.on('data', (chunk: Buffer) => chunks.push(chunk));
      document.on('error', reject);
      document.on('end', () => resolve(Buffer.concat(chunks)));

      const pageWidth = document.page.width;
      const contentWidth = pageWidth - left * 2;
      const top = 52;

      // En-tête : logo (ou nom de l'entreprise) à gauche, lieu et date à droite.
      let headerBottom = top + 20;
      if (company.name) {
        let drawn = false;
        if (company.logo) {
          try {
            document.image(company.logo, left, top, {
              fit: [130, 44],
              valign: 'center',
            });
            headerBottom = top + 44;
            drawn = true;
          } catch {
            drawn = false;
          }
        }
        if (!drawn) {
          document
            .font('Helvetica-Bold')
            .fontSize(16)
            .fillColor('#0f766e')
            .text(company.name, left, top + 6, { width: contentWidth / 2 });
          headerBottom = Math.max(headerBottom, document.y);
        }
      }
      // À droite : lieu et date, puis le numéro d'ordre juste en dessous.
      const city = this.cityOf(company.address);
      const dateLine = `${city ? `${city} le` : 'Le'} ${this.formatShortDate(company.issuedAt)}`;
      document
        .font('Times-Bold')
        .fontSize(11)
        .fillColor(ink)
        .text(dateLine, pageWidth / 2, top + 14, {
          width: contentWidth / 2,
          align: 'right',
        })
        .moveDown(0.3)
        .text(`N° d’ordre : ${company.reference}`, pageWidth / 2, undefined, {
          width: contentWidth / 2,
          align: 'right',
        });
      headerBottom = Math.max(headerBottom, document.y);

      // Titre centré.
      document
        .font('Times-Bold')
        .fontSize(22)
        .text(title, left, headerBottom + 56, {
          width: contentWidth,
          align: 'center',
        });
      document.moveDown(1.2);

      // Corps : paragraphes justifiés. La date figurant déjà en haut,
      // la ligne finale « Fait le … » du modèle n'est pas répétée.
      document.font('Times-Roman').fontSize(12).fillColor(ink);
      const paragraphs = body
        .split(/\n\s*\n/)
        .map((paragraph) => paragraph.trim())
        .filter(Boolean);
      if (
        paragraphs.length > 1 &&
        /^Fait\b/i.test(paragraphs[paragraphs.length - 1])
      ) {
        paragraphs.pop();
      }
      for (const paragraph of paragraphs) {
        document.text(paragraph, left, undefined, {
          width: contentWidth,
          align: 'justify',
          lineGap: 4,
        });
        document.moveDown(0.9);
      }

      // « Signature » à droite, avec la place du cachet en dessous.
      if (
        document.y + 130 >
        document.page.height - document.page.margins.bottom
      ) {
        document.addPage();
      }
      document.moveDown(1.5);
      document
        .font('Times-Roman')
        .fontSize(13)
        .text('Signature', left, undefined, {
          width: contentWidth,
          align: 'right',
        });

      // Pied de page sur chaque page : un trait puis les coordonnées sur une ligne.
      const footerParts = company.name
        ? [
            company.name.toLocaleUpperCase('fr-FR'),
            company.phone ? `Tél: ${company.phone}` : null,
            company.address ? `Adresse: ${company.address}` : null,
            company.taxId ? `MF: ${company.taxId}` : null,
          ].filter(Boolean)
        : [];
      const range = document.bufferedPageRange();
      for (
        let index = range.start;
        index < range.start + range.count;
        index++
      ) {
        document.switchToPage(index);
        const bottomMargin = document.page.margins.bottom;
        document.page.margins.bottom = 0;
        const lineY = document.page.height - footerHeight;
        if (footerParts.length) {
          document
            .moveTo(left, lineY)
            .lineTo(pageWidth - left, lineY)
            .lineWidth(0.8)
            .strokeColor('#444444')
            .stroke();
          document
            .font('Times-Bold')
            .fontSize(8.5)
            .fillColor(ink)
            .text(footerParts.join('  '), left, lineY + 10, {
              width: contentWidth,
              align: 'center',
            });
        }
        if (range.count > 1) {
          document
            .font('Times-Roman')
            .fontSize(8)
            .fillColor('#555555')
            .text(
              `Page ${index - range.start + 1} / ${range.count}`,
              left,
              lineY + 32,
              {
                width: contentWidth,
                align: 'center',
                lineBreak: false,
              },
            );
        }
        document.page.margins.bottom = bottomMargin;
      }
      document.end();
    });
  }

  /** Ville de l'entreprise : dernier élément de l'adresse (« …, 3021, Sakiet Ezzit, Sfax » → « Sfax »). */
  private cityOf(address: string | null): string | null {
    const parts = (address ?? '')
      .split(',')
      .map((part) => part.replace(/\d+/g, '').trim())
      .filter(Boolean);
    return parts.length ? parts[parts.length - 1] : null;
  }

  /** 29/05/2026 */
  private formatShortDate(value: Date): string {
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'Africa/Tunis',
    }).format(value);
  }
}

type CertificateLetterhead = {
  name: string | null;
  address: string | null;
  phone: string | null;
  taxId: string | null;
  logo: Buffer | null;
  issuedAt: Date;
  reference: string;
};
