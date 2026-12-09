import { Component, OnInit, inject, signal } from '@angular/core';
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
};

@Component({
  selector: 'app-certificates',
  imports: [ReactiveFormsModule],
  template: `
    <section class="page-heading">
      <div>
        <p class="eyebrow">DOCUMENTS RH</p>
        <h1>Attestations</h1>
        <p>Créez des modèles, insérez des variables et générez des PDF prêts à imprimer.</p>
      </div>
      <button class="secondary" type="button" (click)="load()">Actualiser</button>
    </section>

    @if (error()) {
      <p class="notice error" role="alert">{{ error() }}</p>
    }
    @if (success()) {
      <p class="notice success" role="status">{{ success() }}</p>
    }

    @if (loading()) {
      <p class="empty-state">Chargement des modèles...</p>
    } @else {
      @if (isManager()) {
        <section class="panel">
          <div class="section-title">
            <div>
              <h2>{{ editingTemplateId() ? 'Modifier le modèle' : 'Créer un modèle' }}</h2>
              <p class="helper-text">
                Rédigez le texte et insérez les variables depuis la liste; les champs inconnus sont
                refusés.
              </p>
            </div>
            @if (editingTemplateId()) {
              <button class="secondary" type="button" (click)="newTemplate()">
                Nouveau modèle
              </button>
            }
          </div>

          <form class="template-form" [formGroup]="templateForm" (ngSubmit)="saveTemplate()">
            <label for="template-code">Code unique</label>
            <input
              id="template-code"
              formControlName="code"
              [readonly]="editingTemplateId() !== null"
              placeholder="ATTESTATION_TRAVAIL"
            />
            <label for="template-name">Nom du modèle</label>
            <input id="template-name" formControlName="name" />
            <label for="template-description">Description (facultative)</label>
            <input id="template-description" formControlName="description" />

            <label for="template-body">Contenu de l’attestation</label>
            <div class="editor-column">
              <textarea
                #bodyEditor
                id="template-body"
                formControlName="body"
                rows="12"
                maxlength="12000"
                placeholder="Nous soussignés, attestons que..."
              ></textarea>
              <div class="variable-list" aria-label="Insérer une variable">
                @for (variable of variables(); track variable.key) {
                  <button
                    type="button"
                    class="variable"
                    (click)="insertVariable(variable, bodyEditor)"
                  >
                    + {{ variable.label }}
                  </button>
                }
              </div>
              <small>{{ templateForm.controls.body.value.length }} / 12000 caractères</small>
            </div>

            @if (editingTemplateId()) {
              <label for="template-active">État du modèle</label>
              <select id="template-active" formControlName="isActive">
                <option [ngValue]="true">Actif</option>
                <option [ngValue]="false">Inactif</option>
              </select>
            }

            <div class="form-actions">
              <button type="submit" [disabled]="templateForm.invalid || saving()">
                {{
                  saving()
                    ? 'Enregistrement...'
                    : editingTemplateId()
                      ? 'Enregistrer'
                      : 'Créer le modèle'
                }}
              </button>
              @if (editingTemplateId()) {
                <button
                  class="danger"
                  type="button"
                  (click)="deleteTemplate()"
                  [disabled]="saving()"
                >
                  Supprimer
                </button>
              }
            </div>
          </form>

          <div class="preview">
            <h3>Aperçu avec des données d’exemple</h3>
            <pre>{{ previewBody() || 'Le contenu du modèle apparaîtra ici.' }}</pre>
          </div>
        </section>
      }

      <section class="panel">
        <h2>Modèles disponibles</h2>
        @if (templates().length === 0) {
          <p class="empty-state">Aucun modèle actif. Un responsable RH peut en créer un.</p>
        } @else {
          @for (template of templates(); track template.id) {
            <div class="managed-row">
              <span>
                <strong>{{ template.name }}</strong>
                <small> {{ template.code }} · {{ template.isActive ? 'Actif' : 'Inactif' }}</small>
                @if (template.description) {
                  <small class="description">{{ template.description }}</small>
                }
              </span>
              @if (isManager()) {
                <button class="secondary" type="button" (click)="editTemplate(template)">
                  Modifier
                </button>
                <button
                  class="secondary"
                  type="button"
                  (click)="toggleTemplate(template)"
                  [disabled]="saving()"
                >
                  {{ template.isActive ? 'Désactiver' : 'Réactiver' }}
                </button>
              }
            </div>
          }
        }
      </section>

      @if (isManager()) {
        <section class="panel">
          <h2>Générer une attestation</h2>
          <p class="helper-text">
            Le PDF est généré à la demande. Pour l’impression, ouvrez-le dans le lecteur PDF du
            navigateur.
          </p>
          @if (employees().length === 0) {
            <p class="empty-state">
              Aucun employé disponible. Créez d’abord sa fiche dans Employés.
            </p>
          } @else {
            <form class="generate-form" [formGroup]="generateForm">
              <label for="generate-template">Modèle actif</label>
              <select id="generate-template" formControlName="templateId">
                <option value="">Choisir un modèle</option>
                @for (template of activeTemplates(); track template.id) {
                  <option [value]="template.id">{{ template.name }}</option>
                }
              </select>
              <label for="generate-employee">Employé</label>
              <select id="generate-employee" formControlName="employeeId">
                <option value="">Choisir un employé</option>
                @for (employee of employees(); track employee.id) {
                  <option [value]="employee.id">
                    {{ employee.employeeNumber }} — {{ employee.firstName }} {{ employee.lastName }}
                  </option>
                }
              </select>
              <div class="form-actions">
                <button
                  type="button"
                  [disabled]="generateForm.invalid || generating()"
                  (click)="generatePdf('download')"
                >
                  Télécharger le PDF
                </button>
                <button
                  type="button"
                  class="secondary"
                  [disabled]="generateForm.invalid || generating()"
                  (click)="generatePdf('print')"
                >
                  Ouvrir pour imprimer
                </button>
              </div>
            </form>
          }
        </section>
      }
    }
  `,
  styles: `
    .page-heading,
    .section-title {
      align-items: center;
      display: flex;
      gap: 1rem;
      justify-content: space-between;
    }
    .page-heading {
      margin-bottom: 1.5rem;
    }
    .page-heading h1 {
      color: #17213a;
      font-size: 2rem;
      margin: 0.35rem 0;
    }
    .page-heading p:last-child,
    .helper-text,
    .empty-state {
      color: #6b7488;
    }
    .eyebrow {
      color: #64708a;
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.12em;
    }
    .panel {
      background: #fff;
      border: 1px solid #e8ebf2;
      border-radius: 0.9rem;
      margin-bottom: 1.25rem;
      padding: 1.25rem;
    }
    .panel h2 {
      margin-top: 0;
    }
    .template-form,
    .generate-form {
      align-items: start;
      display: grid;
      gap: 0.65rem 0.8rem;
      grid-template-columns: minmax(160px, 220px) minmax(240px, 1fr);
      max-width: 900px;
    }
    label {
      color: #56617a;
      font-size: 0.85rem;
      padding-top: 0.55rem;
    }
    input,
    select,
    textarea {
      background: #fff;
      border: 1px solid #dce1eb;
      border-radius: 0.45rem;
      color: #17213a;
      font: inherit;
      min-height: 2.45rem;
      padding: 0.55rem 0.65rem;
      width: 100%;
    }
    textarea {
      line-height: 1.55;
      resize: vertical;
    }
    .editor-column {
      display: grid;
      gap: 0.55rem;
    }
    .variable-list {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
    }
    .variable {
      background: #f1f4ff;
      border: 1px solid #dce4ff;
      border-radius: 999px;
      color: #263b78;
      cursor: pointer;
      font: inherit;
      font-size: 0.76rem;
      padding: 0.35rem 0.55rem;
    }
    .editor-column > small {
      color: #778198;
      text-align: right;
    }
    button {
      border-radius: 0.45rem;
      cursor: pointer;
      font: inherit;
      padding: 0.55rem 0.75rem;
    }
    button:disabled {
      cursor: not-allowed;
      opacity: 0.55;
    }
    .form-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      grid-column: 2;
    }
    .form-actions button {
      background: #3658d4;
      border: 1px solid #3658d4;
      color: #fff;
    }
    .secondary {
      background: #fff;
      border: 1px solid #dce1eb;
      color: #34405a;
    }
    .danger {
      background: #fff;
      border: 1px solid #efc7c4;
      color: #b42318;
    }
    .preview {
      border-top: 1px solid #edf0f5;
      margin-top: 1.25rem;
      padding-top: 0.75rem;
    }
    .preview h3 {
      color: #34405a;
      font-size: 0.95rem;
    }
    .preview pre {
      background: #f8f9fc;
      border: 1px solid #e8ebf2;
      border-radius: 0.55rem;
      color: #26324b;
      font: inherit;
      line-height: 1.6;
      min-height: 5rem;
      overflow-wrap: anywhere;
      padding: 1rem;
      white-space: pre-wrap;
    }
    .managed-row {
      align-items: center;
      border-top: 1px solid #edf0f5;
      display: flex;
      flex-wrap: wrap;
      gap: 0.55rem;
      justify-content: space-between;
      padding: 0.75rem 0;
    }
    .managed-row > span {
      display: grid;
      flex: 1 1 260px;
      gap: 0.25rem;
    }
    .managed-row small {
      color: #778198;
      font-size: 0.78rem;
    }
    .description {
      overflow-wrap: anywhere;
    }
    .empty-state {
      padding: 0.75rem 0;
    }
    @media (max-width: 650px) {
      .template-form,
      .generate-form {
        grid-template-columns: 1fr;
      }
      .form-actions {
        grid-column: 1;
      }
      label {
        padding-top: 0.25rem;
      }
      .page-heading {
        align-items: flex-start;
      }
      .panel {
        padding: 0.9rem;
      }
    }
  `,
})
export class CertificatesComponent implements OnInit {
  private readonly api = inject(CertificatesApiService);
  private readonly employeesApi = inject(EmployeesApiService);
  readonly auth = inject(AuthService);
  readonly isManager = () => this.auth.hasPermission('certificate.manage');

  readonly templates = signal<CertificateTemplate[]>([]);
  readonly variables = signal<CertificateVariable[]>([]);
  readonly employees = signal<EmployeeRecord[]>([]);
  readonly editingTemplateId = signal<string | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly generating = signal(false);
  readonly error = signal('');
  readonly success = signal('');

  readonly templateForm = new FormGroup({
    code: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/^[A-Z][A-Z0-9_-]*$/)],
    }),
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
        this.isManager() && this.auth.hasPermission('employee.manage')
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

  newTemplate(): void {
    this.editingTemplateId.set(null);
    this.templateForm.reset({
      code: '',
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
      code: template.code,
      name: template.name,
      description: template.description ?? '',
      body: template.body,
      isActive: template.isActive,
    });
    this.error.set('');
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
          code: value.code.trim().toUpperCase(),
          name: value.name.trim(),
          description: value.description.trim(),
          body: value.body.trim(),
        });
    this.run(
      request,
      'Le modèle n’a pas pu être enregistré. Vérifiez le code, le contenu et les variables.',
      () => {
        this.newTemplate();
        this.success.set('Le modèle a été enregistré.');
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

  deleteTemplate(): void {
    const id = this.editingTemplateId();
    if (!id || !window.confirm('Supprimer définitivement ce modèle ?')) return;
    this.run(this.api.deleteTemplate(id), 'Le modèle n’a pas pu être supprimé.', () => {
      this.newTemplate();
      this.success.set('Le modèle a été supprimé.');
      this.load();
    });
  }

  generatePdf(action: 'download' | 'print'): void {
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
