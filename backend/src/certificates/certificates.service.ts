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
      orderBy: [{ name: 'asc' }],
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

    const issuedAt = new Date();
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
   * Papier à en-tête : logo et nom de l'entreprise en haut, titre encadré,
   * texte justifié, bloc signature, et coordonnées de l'entreprise en pied de page.
   */
  private renderPdf(
    title: string,
    body: string,
    company: CertificateLetterhead,
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const accent = '#3730a3';
      const muted = '#5b6478';
      const left = 64;
      const footerHeight = 86;
      const document = new PDFDocument({
        size: 'A4',
        margins: { top: 48, left, right: left, bottom: footerHeight + 24 },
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

      // En-tête : logo (ou initiales) puis nom et coordonnées de l'entreprise.
      if (company.name) {
        const top = 40;
        const logoSize = 72;
        if (company.logo) {
          try {
            document.image(company.logo, left, top, {
              fit: [logoSize, logoSize],
              align: 'center',
              valign: 'center',
            });
          } catch {
            this.drawInitials(
              document,
              company.name,
              left,
              top,
              logoSize,
              accent,
            );
          }
        } else {
          this.drawInitials(
            document,
            company.name,
            left,
            top,
            logoSize,
            accent,
          );
        }
        const textX = left + logoSize + 18;
        const textWidth = pageWidth - left - textX;
        document
          .font('Helvetica-Bold')
          .fontSize(20)
          .fillColor(accent)
          .text(company.name.toLocaleUpperCase('fr-FR'), textX, top + 6, {
            width: textWidth,
          });
        const details = [
          company.address,
          [
            company.phone ? `Tél : ${company.phone}` : null,
            company.taxId ? `Matricule fiscal : ${company.taxId}` : null,
          ]
            .filter(Boolean)
            .join('   •   '),
        ].filter(Boolean);
        document.font('Helvetica').fontSize(9).fillColor(muted);
        for (const line of details) {
          document
            .moveDown(0.25)
            .text(line as string, textX, undefined, { width: textWidth });
        }
        const ruleY = Math.max(top + logoSize, document.y) + 12;
        document.rect(left, ruleY, contentWidth, 2.5).fill(accent);
        document.rect(left, ruleY + 5, contentWidth, 0.8).fill('#a5b4fc');
        document.y = ruleY + 40;
      } else {
        document.y = 72;
      }

      // Titre dans un cadre grisé.
      const boxWidth = Math.min(380, contentWidth);
      const boxX = (pageWidth - boxWidth) / 2;
      const boxY = document.y;
      document.font('Helvetica-Bold').fontSize(15);
      const titleText = title.toLocaleUpperCase('fr-FR');
      const titleHeight = document.heightOfString(titleText, {
        width: boxWidth - 24,
      });
      const boxHeight = titleHeight + 20;
      document
        .rect(boxX, boxY, boxWidth, boxHeight)
        .lineWidth(1)
        .fillAndStroke('#eef0f6', '#8b93a7');
      document.fillColor('#111827').text(titleText, boxX + 12, boxY + 10, {
        width: boxWidth - 24,
        align: 'center',
      });
      document.x = left;
      document.y = boxY + boxHeight + 36;

      // Corps : paragraphes justifiés ; « Fait le … » aligné à droite.
      document.font('Helvetica').fontSize(12).fillColor('#1f2937');
      const paragraphs = body
        .split(/\n\s*\n/)
        .map((paragraph) => paragraph.trim())
        .filter(Boolean);
      for (const paragraph of paragraphs) {
        const closing = /^Fait\b/i.test(paragraph);
        if (closing) document.moveDown(0.6);
        document.text(paragraph, left, undefined, {
          width: contentWidth,
          align: closing ? 'right' : 'justify',
          indent: closing ? 0 : 28,
          lineGap: 6,
        });
        document.moveDown(1);
      }

      // Bloc signature à droite, avec la place pour le cachet.
      if (company.name) {
        const blockHeight = 110;
        if (
          document.y + blockHeight >
          document.page.height - document.page.margins.bottom
        ) {
          document.addPage();
        }
        const blockX = pageWidth / 2 + 20;
        const blockWidth = pageWidth - left - blockX;
        document.moveDown(1);
        document
          .font('Helvetica')
          .fontSize(11)
          .fillColor('#1f2937')
          .text(`Pour ${company.name}`, blockX, undefined, {
            width: blockWidth,
            align: 'center',
          });
        document
          .moveDown(0.2)
          .font('Helvetica-Bold')
          .text('La Direction', blockX, undefined, {
            width: blockWidth,
            align: 'center',
            underline: true,
          });
        document
          .moveDown(0.3)
          .font('Helvetica-Oblique')
          .fontSize(8.5)
          .fillColor(muted)
          .text('Signature et cachet', blockX, undefined, {
            width: blockWidth,
            align: 'center',
          });
      }

      // Pied de page sur chaque page : coordonnées de l'entreprise.
      const range = document.bufferedPageRange();
      for (
        let index = range.start;
        index < range.start + range.count;
        index++
      ) {
        document.switchToPage(index);
        const bottomMargin = document.page.margins.bottom;
        document.page.margins.bottom = 0;
        const footerY = document.page.height - footerHeight;
        document.rect(left, footerY, contentWidth, 1.5).fill(accent);
        let lineY = footerY + 10;
        const footerLine = (
          text: string,
          font: string,
          size: number,
          color: string,
        ) => {
          document
            .font(font)
            .fontSize(size)
            .fillColor(color)
            .text(text, left, lineY, {
              width: contentWidth,
              align: 'center',
              lineBreak: false,
            });
          lineY += size + 4;
        };
        if (company.name) {
          footerLine(company.name, 'Helvetica-Bold', 9, accent);
          if (company.address)
            footerLine(`Siège : ${company.address}`, 'Helvetica', 8, muted);
          const contact = [
            company.phone ? `Tél : ${company.phone}` : null,
            company.taxId ? `Matricule fiscal : ${company.taxId}` : null,
          ].filter(Boolean);
          if (contact.length)
            footerLine(contact.join('   •   '), 'Helvetica', 8, muted);
        }
        if (range.count > 1) {
          footerLine(
            `Page ${index - range.start + 1} / ${range.count}`,
            'Helvetica',
            7.5,
            muted,
          );
        }
        document.page.margins.bottom = bottomMargin;
      }
      document.end();
    });
  }

  /** Pastille aux initiales quand l'entreprise n'a pas de logo lisible. */
  private drawInitials(
    document: PDFKit.PDFDocument,
    name: string,
    x: number,
    y: number,
    size: number,
    color: string,
  ): void {
    const initials =
      name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((word) => word[0]?.toLocaleUpperCase('fr-FR'))
        .join('') || '?';
    document.circle(x + size / 2, y + size / 2, size / 2).fill(color);
    document
      .font('Helvetica-Bold')
      .fontSize(size / 2.6)
      .fillColor('#ffffff')
      .text(initials, x, y + size / 2 - size / 5.2, {
        width: size,
        align: 'center',
      });
  }
}

type CertificateLetterhead = {
  name: string | null;
  address: string | null;
  phone: string | null;
  taxId: string | null;
  logo: Buffer | null;
};
