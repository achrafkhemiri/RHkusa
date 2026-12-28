import { Component, ElementRef, OnInit, ViewChild, inject, signal, computed } from '@angular/core';
import { PdfPreviewDialogComponent } from '../../shared/pdf-preview/pdf-preview-dialog.component';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { previewCode } from '../../shared/sequential-code';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { forkJoin, Observable, of } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import {
  CertificateTemplate,
  CertificateVariable,
  CertificatesApiService,
} from '../../core/certificates/certificates-api.service';
import { EmployeeRecord, EmployeesApiService } from '../../core/employees/employees-api.service';

const previewValues: Record<string, string> = {
  'employee.firstName': 'Amine',
  'employee.lastName': 'Exemple',
  'employee.fullName': 'Amine Exemple',
  'employee.employeeNumber': 'EMP-001',
  'employee.email': 'amine@example.test',
  'employee.phone': '+33 1 23 45 67 89',
  'employee.hiredAt': '1 janvier 2024',
  'employee.position': 'Gestionnaire RH',
  'organization.company': 'Entreprise Exemple',
  'organization.companyAddress': '12 rue Exemple, Paris',
  'organization.branch': 'Agence Paris',
  'organization.department': 'Ressources humaines',
  'certificate.issueDate': '8 décembre 2026',
  'employee.cin': '01234567',
  'employee.contractType': 'CDI',
  'employee.monthlyGrossSalary': '1 850,000 TND',
  'contract.startDate': '1 janvier 2024',
  'contract.endDate': 'ce jour',
  'certificate.reason': 'Motif saisi par l’employé',
  'certificate.number': '2026/0001',
  'employee.civility': 'Monsieur',
  'employee.gender': 'Masculin',
  'employee.birthDate': '12 mars 1995',
  'employee.birthPlace': 'Tunis',
  'employee.nationality': 'Tunisienne',
  'employee.maritalStatus': 'Marié(e)',
  'employee.childrenCount': '2',
  'employee.address': '5 avenue Habib Bourguiba, Tunis',
  'employee.cinIssuedAt': '4 juin 2015',
  'employee.cinIssuedPlace': 'Tunis',
  'employee.passportNumber': 'A1234567',
  'employee.passportExpiresAt': '30 septembre 2030',
  'employee.degreeLevel': 'Master',
  'employee.degreeName': 'Génie logiciel',
  'employee.institution': 'Université de Tunis',
  'employee.skillDomain': 'Informatique',
  'employee.specialties': 'Développeur Front-End, Ingénieur DevOps',
  'employee.experience': 'Junior (1-3 ans)',
  'employee.cnssNumber': '12345678-01',
  'employee.rib': '01234567890123456789',
  'organization.companyTaxId': '1234567A/A/M/000',
  'organization.companyPhone': '+216 71 000 000',
  'organization.team': 'Équipe développement',
};

@Component({
  selector: 'app-certificates',
  imports: [ReactiveFormsModule, PdfPreviewDialogComponent],
  templateUrl: './certificates.component.html',
  styleUrl: './certificates.component.scss',
})
export class CertificatesComponent implements OnInit {
  private readonly api = inject(CertificatesApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly employeesApi = inject(EmployeesApiService);
  @ViewChild('templateDialog') private templateDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild(PdfPreviewDialogComponent) private pdfPreview?: PdfPreviewDialogComponent;
  readonly auth = inject(AuthService);
  /** Gérer les modèles (créer, modifier, supprimer). */
  readonly isManager = () => this.auth.hasPermission('certificate.manage');
  /** Générer une attestation pour un collaborateur (lecture des attestations). */
  readonly canGenerate = () => this.auth.hasPermission('certificate.read');

  readonly templates = signal<CertificateTemplate[]>([]);
  readonly variables = signal<CertificateVariable[]>([]);
  /** Variables regroupées par thème, dans l'ordre reçu. */
  readonly variableGroups = computed(() => {
    const groups = new Map<string, CertificateVariable[]>();
    for (const variable of this.variables()) {
      const name = variable.group ?? 'Autres';
      groups.set(name, [...(groups.get(name) ?? []), variable]);
    }
    return [...groups.entries()].map(([name, items]) => ({ name, items }));
  });
  readonly employees = signal<EmployeeRecord[]>([]);
  readonly editingTemplateId = signal<string | null>(null);
  readonly templateDialogOpen = signal(false);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly generating = signal(false);
  readonly error = signal('');
  readonly success = signal('');

  readonly templateForm = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2), Validators.maxLength(120)],
    }),
    description: new FormControl('', { nonNullable: true }),
    body: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(20), Validators.maxLength(12000)],
    }),
    isActive: new FormControl(true, { nonNullable: true }),
  });

  readonly generateForm = new FormGroup({
    templateId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    employeeId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    forkJoin({
      templates: this.api.templates(this.isManager()),
      variables: this.api.variables(),
      employees:
        this.canGenerate() && this.auth.hasPermission('employee.all.read')
          ? this.employeesApi.list()
          : of([] as EmployeeRecord[]),
    }).subscribe({
      next: (result) => {
        this.templates.set(result.templates);
        this.variables.set(result.variables);
        this.employees.set(result.employees);
        const activeTemplates = result.templates.filter((template) => template.isActive);
        if (
          !activeTemplates.some(
            (template) => template.id === this.generateForm.controls.templateId.value,
          )
        ) {
          this.generateForm.controls.templateId.setValue(activeTemplates[0]?.id ?? '');
        }
        if (
          !result.employees.some(
            (employee) => employee.id === this.generateForm.controls.employeeId.value,
          )
        ) {
          this.generateForm.controls.employeeId.setValue(result.employees[0]?.id ?? '');
        }
      },
      error: () => this.error.set('Impossible de charger les modèles et les variables.'),
      complete: () => this.loading.set(false),
    });
  }

  activeTemplates(): CertificateTemplate[] {
    return this.templates().filter((template) => template.isActive);
  }

  openTemplateDialog(): void {
    this.newTemplate();
    this.showTemplateDialog();
  }

  closeTemplateDialog(): void {
    const dialog = this.templateDialog?.nativeElement;
    if (dialog?.open) dialog.close();
    this.templateDialogOpen.set(false);
    this.error.set('');
  }

  onTemplateDialogClosed(): void {
    this.templateDialogOpen.set(false);
  }

  onTemplateDialogBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.closeTemplateDialog();
  }

  private showTemplateDialog(): void {
    const dialog = this.templateDialog?.nativeElement;
    if (dialog && !dialog.open) dialog.showModal();
    this.templateDialogOpen.set(dialog?.open ?? false);
  }

  /** Code du modèle : le sien en modification, sinon l'aperçu du code automatique. */
  templateCode(): string {
    const editingId = this.editingTemplateId();
    const editing = editingId ? this.templates().find((template) => template.id === editingId) : null;
    return editing?.code ?? previewCode('certificateTemplate', this.templates().map((template) => template.code));
  }

  newTemplate(): void {
    this.editingTemplateId.set(null);
    this.templateForm.reset({
      name: '',
      description: '',
      body: '',
      isActive: true,
    });
    this.error.set('');
    this.success.set('');
  }

  editTemplate(template: CertificateTemplate): void {
    this.editingTemplateId.set(template.id);
    this.templateForm.reset({
      name: template.name,
      description: template.description ?? '',
      body: template.body,
      isActive: template.isActive,
    });
    this.error.set('');
    this.success.set('');
    this.showTemplateDialog();
  }

  insertVariable(variable: CertificateVariable, editor: HTMLTextAreaElement): void {
    const body = this.templateForm.controls.body.value;
    const start = editor.selectionStart ?? body.length;
    const end = editor.selectionEnd ?? body.length;
    const token = `{{${variable.key}}}`;
    this.templateForm.controls.body.setValue(`${body.slice(0, start)}${token}${body.slice(end)}`);
    requestAnimationFrame(() => {
      editor.focus();
      editor.setSelectionRange(start + token.length, start + token.length);
    });
  }

  previewBody(): string {
    return this.templateForm.controls.body.value.replace(
      /\{\{\s*([\w.]+)\s*\}\}/g,
      (match, key: string) => previewValues[key] ?? match,
    );
  }

  saveTemplate(): void {
    if (this.templateForm.invalid || this.saving()) {
      this.templateForm.markAllAsTouched();
      return;
    }
    const value = this.templateForm.getRawValue();
    const templateId = this.editingTemplateId();
    const request = templateId
      ? this.api.updateTemplate(templateId, {
          name: value.name.trim(),
          description: value.description.trim(),
          body: value.body.trim(),
          isActive: value.isActive,
        })
      : this.api.createTemplate({
          name: value.name.trim(),
          description: value.description.trim(),
          body: value.body.trim(),
        });
    this.run(
      request,
      'Le modèle n’a pas pu être enregistré. Vérifiez le contenu et les variables.',
      (template) => {
        this.newTemplate();
        this.closeTemplateDialog();
        this.success.set(`Le modèle ${template.code} a été enregistré.`);
        this.load();
      },
    );
  }

  toggleTemplate(template: CertificateTemplate): void {
    this.run(
      this.api.updateTemplate(template.id, { isActive: !template.isActive }),
      'Le statut du modèle n’a pas pu être modifié.',
      () => {
        this.success.set(
          template.isActive ? 'Le modèle a été désactivé.' : 'Le modèle a été réactivé.',
        );
        this.load();
      },
    );
  }

  async deleteTemplate(): Promise<void> {
    const id = this.editingTemplateId();
    if (!id) return;
    const confirmed = await this.confirmDialog.confirm({
      title: 'Supprimer ce modèle ?',
      message: 'Le modèle sera supprimé définitivement.',
      details: [{ label: 'Modèle', value: this.templateForm.controls.name.value }],
    });
    if (!confirmed) return;
    this.run(this.api.deleteTemplate(id), 'Le modèle n’a pas pu être supprimé.', () => {
      this.newTemplate();
      this.closeTemplateDialog();
      this.success.set('Le modèle a été supprimé.');
      this.load();
    });
  }

  generatePdf(action: 'download' | 'print' | 'preview'): void {
    if (this.generateForm.invalid || this.generating()) {
      this.generateForm.markAllAsTouched();
      return;
    }
    const { templateId, employeeId } = this.generateForm.getRawValue();
    const printWindow = action === 'print' ? window.open('about:blank', '_blank') : null;
    if (action === 'print' && !printWindow) {
      this.error.set('Autorisez les fenêtres contextuelles pour ouvrir le PDF.');
      return;
    }

    this.generating.set(true);
    this.error.set('');
    this.api.generate(templateId, employeeId).subscribe({
      next: (pdf) => {
        if (action === 'preview') {
          const template = this.templates().find((item) => item.id === templateId);
          this.pdfPreview?.open(pdf, 'attestation.pdf', template?.name ?? 'Attestation');
          return;
        }
        const url = URL.createObjectURL(pdf);
        if (printWindow) {
          printWindow.location.href = url;
          printWindow.focus();
          window.setTimeout(() => URL.revokeObjectURL(url), 300_000);
        } else {
          const link = document.createElement('a');
          link.href = url;
          link.download = 'attestation.pdf';
          link.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
        }
        this.success.set('Le PDF de l’attestation a été généré.');
      },
      error: () => {
        printWindow?.close();
        this.error.set('La génération du PDF a échoué. Vérifiez le modèle et la fiche employé.');
        this.generating.set(false);
      },
      complete: () => this.generating.set(false),
    });
  }

  private run<T>(
    request: Observable<T>,
    errorMessage: string,
    onSuccess: (value: T) => void,
  ): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    request.subscribe({
      next: onSuccess,
      error: () => {
        this.error.set(errorMessage);
        this.saving.set(false);
      },
      complete: () => this.saving.set(false),
    });
  }
}
