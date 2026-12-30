import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { API_URL } from '../../core/api';
import { AuthService } from '../../core/auth/auth.service';
import { EmployeeReferenceData } from '../../core/employees/employees-api.service';
import { EmployeesComponent } from './employees.component';

const REFERENCE_DATA: EmployeeReferenceData = {
  degreeLevels: [{ id: 'lvl-master', label: 'Master' }],
  degreeNames: [{ id: 'deg-gl', label: 'Génie logiciel' }],
  institutions: [{ id: 'inst-esprit', label: 'ESPRIT' }],
  skillDomains: [
    { id: 'dom-info', label: 'Informatique' },
    { id: 'dom-gestion', label: 'Gestion' },
  ],
  skillCategories: [
    { id: 'cat-dev', label: 'Développement', skillDomainId: 'dom-info' },
    { id: 'cat-compta', label: 'Comptabilité', skillDomainId: 'dom-gestion' },
  ],
  experiences: [{ id: 'exp-junior', label: 'Junior (1-3 ans)' }],
  contractTypes: [{ id: 'ct-cdi', label: 'CDI' }],
  qualifications: [{ id: 'q-cadre', label: 'Cadre' }],
  roles: [{ id: 'role-employee', code: 'EMPLOYEE', name: 'Employé' }],
  companies: [{ id: 'co-kusa', name: 'Kusa' }],
  branches: [
    { id: 'br-tunis', name: 'Tunis', companyId: 'co-kusa' },
    { id: 'br-sfax', name: 'Sfax', companyId: 'co-kusa' },
  ],
  departments: [
    { id: 'dep-it', name: 'Informatique', companyId: 'co-kusa', branchId: 'br-tunis' },
    { id: 'dep-rh', name: 'Ressources humaines', companyId: 'co-kusa', branchId: 'br-tunis' },
    { id: 'dep-sfx', name: 'Opérations', companyId: 'co-kusa', branchId: 'br-sfax' },
  ],
  teams: [
    { id: 'team-dev', name: 'Développement', departmentId: 'dep-it' },
    { id: 'team-paie', name: 'Paie', departmentId: 'dep-rh' },
  ],
};

/** Date AAAA-MM-JJ située `years` années avant aujourd'hui. */
function yearsAgo(years: number): string {
  const date = new Date();
  date.setFullYear(date.getFullYear() - years);
  return date.toISOString().slice(0, 10);
}

/** Date du jour (heure locale) au format AAAA-MM-JJ. */
function todayLocal(): string {
  const today = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
}

/** Types de congé à solde : commun (personnalisé pour Kusa), propre à Kusa, propre à une autre entreprise. */
const LEAVE_TYPES: NonNullable<EmployeeReferenceData['leaveTypes']> = [
  {
    id: 'lt-annual',
    code: 'ANNUAL',
    name: 'Congé annuel',
    isActive: true,
    accrualMethod: 'MONTHLY',
    accrualDays: 1.5,
    accrueAtPeriodStart: false,
    prorateOpeningPeriod: false,
    companyId: null,
    companySettings: [{ companyId: 'co-kusa', name: 'Congé annuel Kusa', accrualDays: 2 }],
  },
  {
    id: 'lt-sick',
    code: 'SICK',
    name: 'Congé maladie',
    isActive: true,
    accrualMethod: 'ANNUAL',
    accrualDays: 3,
    accrueAtPeriodStart: true,
    companyId: 'co-kusa',
  },
  {
    id: 'lt-other',
    code: 'OTHER',
    name: 'Congé d’une autre entreprise',
    isActive: true,
    accrualMethod: 'MANUAL',
    accrualDays: 10,
    accrueAtPeriodStart: true,
    companyId: 'co-autre',
  },
];

describe('EmployeesComponent — popup « Ajouter un employé » de l’organigramme', () => {
  let fixture: ComponentFixture<EmployeesComponent>;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [EmployeesComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: AuthService, useValue: { hasPermission: () => true } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(EmployeesComponent);
    http = TestBed.inject(HttpTestingController);
    fixture.componentRef.setInput('preset', {
      companyId: 'co-kusa',
      branchId: 'br-tunis',
      departmentId: 'dep-it',
      teamId: 'team-dev',
      leadership: 'TEAM_LEAD',
    });
    fixture.detectChanges();
    http.expectOne(`${API_URL}/employees`).flush([]);
    http.expectOne(`${API_URL}/employees/reference-data`).flush(REFERENCE_DATA);
    await fixture.whenStable();
    fixture.detectChanges();
  });

  afterEach(() => http.match(() => true));

  it('affiche seulement le formulaire, préremplit et verrouille l’affectation et le poste', () => {
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('.employees-page')).toBeNull();
    expect(element.querySelector('dialog.employee-dialog')).not.toBeNull();

    const controls = fixture.componentInstance.employeeForm.controls;
    for (const name of ['companyId', 'branchId', 'departmentId', 'teamId', 'post'] as const) {
      expect(controls[name].disabled).withContext(name).toBeTrue();
    }
    expect(controls.post.value).toBe('LEAD:TEAM_LEAD');
    expect(controls.teamId.value).toBe('team-dev');
    expect(controls.isTeamLead.value).toBeTrue();
  });

  it('enregistre depuis la popup et prévient l’organigramme', () => {
    const component = fixture.componentInstance;
    const created: unknown[] = [];
    component.created.subscribe((employee) => created.push(employee));
    component.employeeForm.patchValue({
      lastName: 'Ben Salah',
      firstName: 'Éloïse',
      username: 'bensalah.eloise',
      birthDate: yearsAgo(30),
      cin: '12345678',
      address: '10 rue de Carthage, Tunis',
      email: 'eloise@example.com',
      phone: '+216 22 333 444',
      roleId: 'role-employee',
      hiredAt: yearsAgo(2),
      experienceId: 'exp-junior',
      contractTypeId: 'ct-cdi',
    });
    component.saveEmployee();

    const request = http.expectOne((req) => req.method === 'POST' && req.url === `${API_URL}/employees`);
    expect(request.request.body).toEqual(
      jasmine.objectContaining({
        companyId: 'co-kusa',
        branchId: 'br-tunis',
        departmentId: 'dep-it',
        teamId: 'team-dev',
        ledTeamId: 'team-dev',
        roleId: 'role-employee',
        leadershipPermissionMode: 'MERGE',
      }),
    );
    request.flush({ id: 'emp-1', employeeNumber: 'EMP-0001', firstName: 'Éloïse', lastName: 'Ben Salah', status: 'ACTIVE' });
    expect(created.length).toBe(1);
  });
});

describe('EmployeesComponent — formulaire employé', () => {
  let fixture: ComponentFixture<EmployeesComponent>;
  let component: EmployeesComponent;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [EmployeesComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: AuthService, useValue: { hasPermission: () => true } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(EmployeesComponent);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne(`${API_URL}/employees`).flush([]);
    http.expectOne(`${API_URL}/employees/reference-data`).flush(REFERENCE_DATA);
    await fixture.whenStable();
    component.newEmployee();
  });

  afterEach(() => {
    // Les suggestions de nom d'utilisateur différées peuvent rester en attente : on les ignore.
    http.match(() => true);
  });

  function fillValidForm(): void {
    component.employeeForm.patchValue({
      lastName: 'Ben Salah',
      firstName: 'Éloïse',
      username: 'bensalah.eloise',
      birthDate: yearsAgo(30),
      cin: '12345678',
      address: '10 rue de Carthage, Tunis',
      email: 'Eloise.BenSalah@example.com',
      phone: '+216 22 333 444',
      roleId: 'role-employee',
      hiredAt: yearsAgo(2),
      experienceId: 'exp-junior',
      contractTypeId: 'ct-cdi',
      companyId: 'co-kusa',
      branchId: 'br-tunis',
      departmentId: 'dep-it',
    });
  }

  /** Réponse du serveur à la vérification des identifiants uniques (étape « Identité »). */
  function answerIdentity(conflicts: Record<string, string> = {}): void {
    http
      .expectOne((req) => req.url === `${API_URL}/employees/identity-availability`)
      .flush({ conflicts });
  }

  async function render(): Promise<HTMLElement> {
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement.querySelector('form.employee-form') as HTMLElement;
  }

  function labelsOf(form: HTMLElement): string[] {
    return Array.from(form.querySelectorAll('label[for], .label-text')).map((label) =>
      (label.textContent ?? '').replace('*', '').trim(),
    );
  }

  it('affiche les étapes avec tous les champs demandés, dans l’ordre', async () => {
    fillValidForm();
    component.employeeForm.patchValue({ skillDomainId: 'dom-info' });
    let form = await render();
    const steps = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('.step-title'),
    ).map((step) => step.textContent?.trim());
    expect(steps).toEqual(['Identité', 'Formation et compétences', 'Poste', 'Affectation', 'Soldes initiaux', 'Fiches']);

    const labels: string[] = [...labelsOf(form)];
    for (let step = 1; step < 4; step++) {
      component.nextStep();
      if (step === 1) answerIdentity();
      form = await render();
      labels.push(...labelsOf(form));
    }

    expect(labels).toEqual([
      'Photo',
      'Nom',
      'Prénom',
      'Nom d’utilisateur',
      'Date de naissance',
      'Lieu de naissance',
      'Sexe',
      'Nationalité',
      'Situation familiale',
      'Nombre d’enfants',
      'CIN',
      'CIN délivrée le',
      'CIN délivrée à',
      'Numéro de passeport',
      'Passeport valable jusqu’au',
      'Adresse',
      'E-mail',
      'Téléphone',
      'Niveau d’études',
      'Spécialité',
      'Établissement',
      'Domaine',
      'Spécialités',
      'Date d’embauche',
      'Expérience',
      'Type de contrat',
      'Poste',
      'Salaire mensuel brut (TND)',
      'Numéro CNSS',
      'RIB bancaire',
      'Spécialité du poste',
      'Entreprise',
      'Branche (optionnelle)',
      'Département (optionnel)',
      'Équipe (optionnelle)',
      'Responsabilités (facultatif)',
    ]);
    const departments = Array.from(form.querySelectorAll('#employee-department option'))
      .map((item) => item.textContent?.trim() ?? '')
      .filter(Boolean);
    expect(departments).toEqual(['Aucun — rattaché à l’entreprise (branche) seulement', 'Informatique', 'Ressources humaines']);
    expect((form.querySelector('.wizard-next') as HTMLButtonElement).textContent?.trim()).toBe('Suivant');

    // Étape « Soldes initiaux » : date d'initialisation par défaut (aujourd'hui).
    component.nextStep();
    form = await render();
    expect(form.textContent).toContain('Date d’initialisation des soldes');
    expect((form.querySelector('#balance-start-date') as HTMLInputElement).value).toBe(todayLocal());

    // Étape facultative « Fiches » : rien d'obligatoire, l'employé peut être créé.
    component.nextStep();
    form = await render();
    expect(form.textContent).toContain('Affectation des fiches');
    const submit = form.querySelector('.wizard-next') as HTMLButtonElement;
    expect(submit.textContent?.trim()).toBe('Créer l’employé');
  });

  it('« Suivant » reste sur l’étape tant qu’elle contient une erreur', () => {
    component.nextStep();
    expect(component.currentStep()).toBe(0);
    expect(component.formError()).toContain('Vérifiez les champs');
    expect(component.fieldError('cin')).toBe('Ce champ est obligatoire');
    // Les champs des étapes suivantes ne sont pas encore signalés.
    expect(component.fieldError('departmentId')).toBe('');
  });

  it('« Suivant » passe à l’étape suivante quand elle est valide, « Précédent » revient', () => {
    fillValidForm();
    component.nextStep();
    answerIdentity();
    expect(component.currentStep()).toBe(1);
    expect(component.formError()).toBe('');
    component.previousStep();
    expect(component.currentStep()).toBe(0);
  });

  it('« Suivant » vérifie dès l’étape Identité qu’un CIN n’est pas déjà utilisé', () => {
    fillValidForm();
    component.nextStep();
    const request = http.expectOne(
      (req) => req.url === `${API_URL}/employees/identity-availability`,
    );
    expect(request.request.params.get('cin')).toBe('12345678');
    expect(request.request.params.get('username')).toBe('bensalah.eloise');
    expect(component.identityChecking()).toBeTrue();
    request.flush({ conflicts: { cin: 'Ce CIN est déjà utilisé' } });

    expect(component.currentStep()).toBe(0);
    expect(component.identityChecking()).toBeFalse();
    expect(component.fieldError('cin')).toBe('Ce CIN est déjà utilisé');
    expect(component.formError()).toContain('Ce CIN est déjà utilisé');

    // Une fois le CIN corrigé, l'erreur disparaît et l'étape suivante s'ouvre.
    component.employeeForm.controls.cin.setValue('87654321');
    expect(component.fieldError('cin')).toBe('');
    component.nextStep();
    answerIdentity();
    expect(component.currentStep()).toBe(1);
  });

  it('signale un e-mail déjà utilisé dès la sortie du champ', () => {
    component.employeeForm.controls.email.setValue('eloise@example.com');
    component.checkIdentityField('email');
    const request = http.expectOne(
      (req) => req.url === `${API_URL}/employees/identity-availability`,
    );
    expect(request.request.params.keys()).toEqual(['email']);
    request.flush({ conflicts: { email: 'Cet e-mail est déjà utilisé' } });
    expect(component.fieldError('email')).toBe('Cet e-mail est déjà utilisé');
  });

  it('cliquer sur une étape plus loin s’arrête à la première étape incomplète', () => {
    component.employeeForm.patchValue({
      lastName: 'Ben Salah',
      firstName: 'Éloïse',
      username: 'bensalah.eloise',
      birthDate: yearsAgo(30),
      cin: '12345678',
      address: 'Tunis',
      email: 'eloise@example.com',
      phone: '22333444',
      roleId: 'role-employee',
    });
    component.goToStep(3);
    answerIdentity();
    expect(component.currentStep()).toBe(2);
    expect(component.fieldError('experienceId')).toBe('Ce champ est obligatoire');
  });

  it('à l’enregistrement, revient à l’étape qui contient une erreur', () => {
    fillValidForm();
    component.employeeForm.controls.contractTypeId.setValue('');
    component.goToStep(3);
    answerIdentity();
    expect(component.currentStep()).toBe(2);
    component.currentStep.set(3);
    component.saveEmployee();

    expect(component.currentStep()).toBe(2);
    expect(component.formError()).toContain('Vérifiez les champs');
    http.expectNone((req) => req.method === 'POST');
  });

  it('refuse l’envoi tant que les champs obligatoires sont vides', () => {
    component.currentStep.set(3);
    component.saveEmployee();

    expect(component.currentStep()).toBe(0);

    expect(component.formError()).toContain('Vérifiez les champs');
    http.expectNone(`${API_URL}/employees`);
    expect(component.fieldError('lastName')).toBe('Ce champ est obligatoire');
    // Seule l’étape affichée est signalée ; le rôle (étape 2) le sera en y arrivant.
    expect(component.fieldError('roleId')).toBe('');
    expect(component.fieldError('username')).toBe('Ce champ est obligatoire');
  });

  it('contrôle l’âge, le CIN, le téléphone et la date d’embauche', () => {
    const controls = component.employeeForm.controls;
    controls.birthDate.setValue(yearsAgo(17));
    controls.cin.setValue('1234');
    controls.phone.setValue('12-ab');
    component.employeeForm.markAllAsTouched();

    expect(component.fieldError('birthDate')).toBe('L’employé doit avoir entre 18 et 70 ans');
    expect(component.fieldError('cin')).toBe('Le CIN doit contenir exactement 8 chiffres');
    expect(component.fieldError('phone')).toBe('Le téléphone doit contenir 8 à 15 chiffres');

    controls.birthDate.setValue(yearsAgo(30));
    controls.hiredAt.setValue(yearsAgo(31));
    expect(component.fieldError('hiredAt')).toBe(
      'La date d’embauche doit être postérieure à la date de naissance',
    );
  });

  it('propose le nom d’utilisateur à partir du nom et du prénom', () => {
    component.employeeForm.patchValue({ lastName: 'Ben Salah', firstName: 'Éloïse' });
    component.regenerateUsername();

    const request = http.expectOne((req) => req.url === `${API_URL}/employees/username-suggestion`);
    expect(request.request.params.get('lastName')).toBe('Ben Salah');
    expect(request.request.params.get('firstName')).toBe('Éloïse');
    request.flush({ username: 'bensalah.eloise' });

    expect(component.employeeForm.controls.username.value).toBe('bensalah.eloise');
    expect(component.usernameState()).toBe('available');
  });

  it('ne remplace plus un nom d’utilisateur saisi à la main', () => {
    component.employeeForm.patchValue({ lastName: 'Ben Salah', firstName: 'Éloïse' });
    component.regenerateUsername();
    const request = http.expectOne((req) => req.url === `${API_URL}/employees/username-suggestion`);
    component.employeeForm.controls.username.setValue('Eloise.B');
    component.onUsernameTyped();
    request.flush({ username: 'bensalah.eloise' });

    expect(component.employeeForm.controls.username.value).toBe('eloise.b');
  });

  it('filtre les départements par entreprise et branche, les équipes par département, les spécialités par domaine', () => {
    const controls = component.employeeForm.controls;
    controls.companyId.setValue('co-kusa');
    expect(component.companyBranches().map((b) => b.id)).toEqual(['br-tunis', 'br-sfax']);
    controls.branchId.setValue('br-tunis');
    expect(component.availableDepartments().map((d) => d.id)).toEqual(['dep-it', 'dep-rh']);
    controls.departmentId.setValue('dep-rh');
    expect(component.departmentTeams().map((t) => t.id)).toEqual(['team-paie']);

    controls.skillDomainId.setValue('dom-gestion');
    expect(component.domainCategories().map((c) => c.id)).toEqual(['cat-compta']);
  });

  it('changer d’entreprise, de branche ou de département vide les niveaux inférieurs', () => {
    component.employeeForm.patchValue({
      companyId: 'co-kusa',
      branchId: 'br-tunis',
      departmentId: 'dep-it',
      teamId: 'team-dev',
    });
    component.onDepartmentChange();
    expect(component.employeeForm.controls.teamId.value).toBe('');

    component.employeeForm.patchValue({ departmentId: 'dep-it', teamId: 'team-dev' });
    component.employeeForm.controls.branchId.setValue('br-sfax');
    component.onBranchChange();
    expect(component.employeeForm.controls.departmentId.value).toBe('');
    expect(component.employeeForm.controls.teamId.value).toBe('');

    component.employeeForm.patchValue({ branchId: 'br-sfax', departmentId: 'dep-sfx' });
    component.onCompanyChange();
    expect(component.employeeForm.getRawValue()).toEqual(
      jasmine.objectContaining({ branchId: '', departmentId: '', teamId: '' }),
    );
  });

  it('envoie uniquement les champs attendus par l’API et affiche le compte créé', () => {
    fillValidForm();
    component.employeeForm.patchValue({
      degreeLevelId: 'lvl-master',
      skillDomainId: 'dom-info',
      skillCategoryIds: ['cat-dev'],
      teamId: 'team-dev',
    });

    component.saveEmployee();

    const request = http.expectOne(
      (req) => req.method === 'POST' && req.url === `${API_URL}/employees`,
    );
    expect(request.request.body).toEqual({
      lastName: 'Ben Salah',
      firstName: 'Éloïse',
      username: 'bensalah.eloise',
      birthDate: yearsAgo(30),
      cin: '12345678',
      address: '10 rue de Carthage, Tunis',
      email: 'eloise.bensalah@example.com',
      phone: '+21622333444',
      gender: null,
      birthPlace: null,
      nationality: null,
      maritalStatus: null,
      childrenCount: null,
      cinIssuedAt: null,
      cinIssuedPlace: null,
      passportNumber: null,
      passportExpiresAt: null,
      cnssNumber: null,
      rib: null,
      monthlyGrossSalary: null,
      degreeLevelId: 'lvl-master',
      degreeNameId: null,
      institutionId: null,
      roleId: 'role-employee',
      skillDomainId: 'dom-info',
      skillCategoryIds: ['cat-dev'],
      hiredAt: yearsAgo(2),
      experienceId: 'exp-junior',
      contractTypeId: 'ct-cdi',
      qualificationIds: [],
      companyId: 'co-kusa',
      branchId: 'br-tunis',
      departmentId: 'dep-it',
      teamId: 'team-dev',
      directedCompanyId: null,
      directedBranchId: null,
      managedDepartmentId: null,
      ledTeamId: null,
      balanceStartDate: todayLocal(),
    });

    request.flush({
      id: 'emp-1',
      employeeNumber: 'EMP-0001',
      firstName: 'Éloïse',
      lastName: 'Ben Salah',
      status: 'ACTIVE',
      account: { username: 'bensalah.eloise', temporaryPassword: '123456789123' },
    });

    expect(component.createdAccount()).toEqual({
      username: 'bensalah.eloise',
      temporaryPassword: '123456789123',
      fullName: 'Éloïse Ben Salah',
    });
  });

  describe('étape « Soldes initiaux »', () => {
    const toBalanceStep = async () => {
      component.referenceData.set({ ...REFERENCE_DATA, leaveTypes: LEAVE_TYPES });
      fillValidForm();
      component.goToStep(4);
      answerIdentity();
      await fixture.whenStable();
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    };
    const typeIn = (form: HTMLElement, id: string, value: string) => {
      const input = form.querySelector(`#opening-${id}`) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };

    it('liste les types de l’entreprise (règle personnalisée comprise) et envoie les soldes saisis', async () => {
      const form = await toBalanceStep();
      expect(component.isBalanceStep()).toBeTrue();
      const rows = Array.from(form.querySelectorAll('.opening-table tbody th')).map((cell) => cell.textContent?.trim());
      expect(rows).toEqual(['Congé annuel Kusa', 'Congé maladie']);
      expect(form.textContent).toContain('2 j / mois');

      component.balanceStartDate.set('2026-06-23');
      typeIn(form, 'lt-annual', '5');
      await fixture.whenStable();
      fixture.detectChanges();
      // Option A : juin compris, 6 mois × 2 j ensuite → 5 + 12 = 17 j au 31/12.
      expect(form.textContent).toContain('+2 j le 31/07/2026');
      expect(form.textContent).toContain('17 j estimés au 31/12/2026');

      component.saveEmployee();
      const request = http.expectOne((req) => req.method === 'POST' && req.url === `${API_URL}/employees`);
      expect(request.request.body).toEqual(
        jasmine.objectContaining({
          balanceStartDate: '2026-06-23',
          openingBalances: [{ leaveTypeId: 'lt-annual', days: 5 }],
        }),
      );
    });

    it('refuse une date avant l’embauche ou un solde invalide', async () => {
      const form = await toBalanceStep();
      component.balanceStartDate.set(yearsAgo(3));
      component.nextStep();
      expect(component.formError()).toContain('ne peut pas précéder la date d’embauche');

      component.balanceStartDate.set(todayLocal());
      typeIn(form, 'lt-sick', '-2');
      component.saveEmployee();
      http.expectNone((req) => req.method === 'POST' && req.url === `${API_URL}/employees`);
      expect(component.formError()).toContain('Solde initial invalide pour « Congé maladie »');
      expect(component.isBalanceStep()).toBeTrue();
    });
  });

  it('chef d’équipe uniquement : dirige l’équipe sans en être membre', () => {
    fillValidForm();
    component.employeeForm.patchValue({ teamId: 'team-dev', isTeamLead: true, teamMember: false });
    component.saveEmployee();

    const request = http.expectOne((req) => req.method === 'POST' && req.url === `${API_URL}/employees`);
    expect(request.request.body).toEqual(
      jasmine.objectContaining({ teamId: null, ledTeamId: 'team-dev', managedDepartmentId: null, directedBranchId: null }),
    );
  });

  it('membre d’équipe et chef de département', () => {
    fillValidForm();
    component.employeeForm.patchValue({ teamId: 'team-dev', isDepartmentManager: true });
    component.saveEmployee();

    const request = http.expectOne((req) => req.method === 'POST' && req.url === `${API_URL}/employees`);
    expect(request.request.body).toEqual(
      jasmine.objectContaining({ teamId: 'team-dev', departmentId: 'dep-it', managedDepartmentId: 'dep-it', ledTeamId: null }),
    );
  });

  it('le poste « Chef d’équipe » rend l’équipe obligatoire et coche la responsabilité, en direct', () => {
    fillValidForm();
    const controls = component.employeeForm.controls;
    controls.post.setValue('LEAD:TEAM_LEAD');
    component.onPostChange();

    // Le rôle d'origine est conservé ; l'équipe devient obligatoire.
    expect(controls.roleId.value).toBe('role-employee');
    expect(controls.teamId.hasError('required')).toBeTrue();
    expect(component.stepError(3)).not.toBe('');
    controls.teamId.markAsTouched();
    expect(component.fieldError('teamId')).toContain('choisissez l’équipe dirigée');

    controls.teamId.setValue('team-dev');
    component.onTeamChange();
    expect(controls.isTeamLead.value).toBeTrue();
    expect(component.stepError(3)).toBe('');

    // Retour à un poste ordinaire : l'équipe redevient facultative et la responsabilité est retirée.
    controls.post.setValue('role-employee');
    component.onPostChange();
    expect(controls.isTeamLead.value).toBeFalse();
    expect(controls.teamId.hasError('required')).toBeFalse();
  });

  it('directeur de branche : branche obligatoire ; département obligatoire pour un chef de département', () => {
    fillValidForm();
    const controls = component.employeeForm.controls;
    controls.post.setValue('LEAD:BRANCH_DIRECTOR');
    component.onPostChange();
    expect(controls.isBranchDirector.value).toBeTrue();
    controls.branchId.setValue('');
    component.onBranchChange();
    expect(controls.branchId.hasError('required')).toBeTrue();
    expect(controls.isBranchDirector.value).toBeFalse();

    controls.post.setValue('LEAD:DEPARTMENT_HEAD');
    component.onPostChange();
    expect(controls.branchId.hasError('required')).toBeFalse();
    expect(controls.departmentId.hasError('required')).toBeTrue();
  });

  it('nomme un directeur de branche en mode « Remplacer » : le mode est envoyé avec son rôle d’origine', () => {
    fillValidForm();
    component.employeeForm.controls.post.setValue('LEAD:BRANCH_DIRECTOR');
    component.onPostChange();
    component.employeeForm.controls.leadershipMode.setValue('REPLACE');
    component.saveEmployee();

    const request = http.expectOne((req) => req.method === 'POST' && req.url === `${API_URL}/employees`);
    expect(request.request.body).toEqual(
      jasmine.objectContaining({
        roleId: 'role-employee',
        directedBranchId: 'br-tunis',
        leadershipPermissionMode: 'REPLACE',
      }),
    );
  });

  it('rôle d’origine facultatif pour un responsable : la fiche est envoyée sans rôle', () => {
    fillValidForm();
    const controls = component.employeeForm.controls;
    controls.post.setValue('LEAD:COMPANY_DIRECTOR');
    component.onPostChange();
    controls.roleId.setValue('');
    expect(controls.roleId.valid).toBeTrue();
    expect(controls.isCompanyDirector.value).toBeTrue();
    component.saveEmployee();

    const request = http.expectOne((req) => req.method === 'POST' && req.url === `${API_URL}/employees`);
    expect(request.request.body.roleId).toBeUndefined();
    expect(request.request.body).toEqual(jasmine.objectContaining({ directedCompanyId: 'co-kusa' }));

    // Poste ordinaire : redevient obligatoire.
    controls.post.setValue('');
    component.onPostChange();
    expect(controls.roleId.hasError('required')).toBeTrue();
  });

  it('lien « ?focus=<id> » de l’alerte : retire les filtres pour montrer l’employé dans l’annuaire', async () => {
    const employee = {
      id: 'emp-old',
      employeeNumber: 'EMP-0001',
      firstName: 'Ali',
      lastName: 'Mansour',
      status: 'ACTIVE' as const,
    };
    component.employees.set([employee]);
    component.search.set('introuvable');
    expect(component.employeesPager.items()).toEqual([]);

    await TestBed.inject(Router).navigate([], { queryParams: { focus: 'emp-old' } });
    await fixture.whenStable();
    expect(component.search()).toBe('');
    expect(component.employeesPager.items().map((item) => item.id)).toEqual(['emp-old']);
  });

  it('alerte avant de remplacer un directeur qui n’a pas de rôle d’origine', () => {
    component.referenceData.set({
      ...REFERENCE_DATA,
      companies: [{ id: 'co-kusa', name: 'Kusa', directorEmployeeId: 'emp-old' }],
    });
    component.employees.set([
      {
        id: 'emp-old',
        employeeNumber: 'EMP-0001',
        firstName: 'Ali',
        lastName: 'Mansour',
        status: 'ACTIVE',
        user: { id: 'u', email: 'a@b.c', username: 'mansour.ali', status: 'ACTIVE', roles: [] },
      },
    ]);
    fillValidForm();
    component.employeeForm.controls.post.setValue('LEAD:COMPANY_DIRECTOR');
    component.onPostChange();
    component.saveEmployee();

    http.expectNone((req) => req.method === 'POST' && req.url === `${API_URL}/employees`);
    expect(component.originAlert()).toEqual({
      id: 'emp-old',
      name: 'Ali Mansour',
      title: 'directeur de l’entreprise « Kusa »',
    });
  });

  it('en modification, la liste « Poste » affiche sa responsabilité, son rôle d’origine et son mode', () => {
    component.referenceData.set({
      ...REFERENCE_DATA,
      departments: REFERENCE_DATA.departments.map((department) =>
        department.id === 'dep-it' ? { ...department, managerEmployeeId: 'emp-9' } : department,
      ),
    });
    component.editEmployee({
      id: 'emp-9',
      employeeNumber: 'EMP-0009',
      firstName: 'Sami',
      lastName: 'Trabelsi',
      status: 'ACTIVE',
      companyId: 'co-kusa',
      branchId: 'br-tunis',
      departmentId: 'dep-it',
      leadershipPermissionMode: 'REPLACE',
      user: {
        id: 'user-9',
        email: 'sami@example.com',
        username: 'trabelsi.sami',
        status: 'ACTIVE',
        roles: [{ role: { id: 'role-employee', code: 'EMPLOYEE', name: 'Employé' } }],
      },
    });

    const controls = component.employeeForm.controls;
    expect(controls.post.value).toBe('LEAD:DEPARTMENT_HEAD');
    expect(controls.roleId.value).toBe('role-employee');
    expect(controls.leadershipMode.value).toBe('REPLACE');
    expect(controls.isDepartmentManager.value).toBeTrue();
    controls.departmentId.setValue('');
    expect(controls.departmentId.hasError('required')).toBeTrue();
  });

  it('le département est facultatif : un employé peut être rattaché à l’entreprise seulement', () => {
    fillValidForm();
    component.employeeForm.patchValue({ branchId: '', departmentId: '', teamId: '' });
    expect(component.employeeForm.controls.departmentId.valid).toBeTrue();
    expect(component.stepError(3)).toBe('');

    component.currentStep.set(3);
    component.saveEmployee();
    const request = http.expectOne((req) => req.method === 'POST' && req.url === `${API_URL}/employees`);
    expect(request.request.body).toEqual(
      jasmine.objectContaining({ companyId: 'co-kusa', branchId: null, departmentId: null, teamId: null }),
    );
  });

  it('affiche le message d’erreur renvoyé par l’API', () => {
    fillValidForm();
    component.saveEmployee();

    http
      .expectOne((req) => req.method === 'POST' && req.url === `${API_URL}/employees`)
      .flush({ message: 'Ce CIN est déjà utilisé' }, { status: 409, statusText: 'Conflict' });

    expect(component.formError()).toBe('Ce CIN est déjà utilisé');
    expect(component.currentStep()).toBe(0);
    expect(component.saving()).toBeFalse();
  });

  it('ajoute une valeur à une liste et la sélectionne', () => {
    component.startAddingValue('institutions', 'institutionId');
    component.newValueLabel.set('ISET Sousse');
    component.saveNewValue();

    const request = http.expectOne(`${API_URL}/employees/reference-data/institutions`);
    expect(request.request.body).toEqual({ label: 'ISET Sousse' });
    request.flush({ id: 'inst-iset', label: 'ISET Sousse' });

    expect(component.referenceList('institutions').map((v) => v.label)).toContain('ISET Sousse');
    expect(component.employeeForm.controls.institutionId.value).toBe('inst-iset');
    expect(component.addingValue()).toBeNull();
  });

  it('modifier : n’envoie ni le rôle ni le nom d’utilisateur s’ils n’ont pas changé', () => {
    component.editEmployee({
      id: 'emp-1',
      employeeNumber: 'EMP-0001',
      firstName: 'Éloïse',
      lastName: 'Ben Salah',
      birthDate: `${yearsAgo(30)}T00:00:00.000Z`,
      cin: '12345678',
      email: 'eloise.bensalah@example.com',
      phone: '+21622333444',
      address: 'Tunis',
      status: 'ACTIVE',
      hiredAt: `${yearsAgo(2)}T00:00:00.000Z`,
      companyId: 'co-kusa',
      experienceId: 'exp-junior',
      contractTypeId: 'ct-cdi',
      branchId: 'br-tunis',
      departmentId: 'dep-it',
      department: REFERENCE_DATA.departments[0],
      user: {
        id: 'user-1',
        email: 'eloise.bensalah@example.com',
        username: 'bensalah.eloise',
        status: 'ACTIVE',
        roles: [{ role: REFERENCE_DATA.roles[0] }],
      },
    });

    expect(component.employeeForm.controls.username.value).toBe('bensalah.eloise');
    expect(component.employeeForm.controls.departmentId.value).toBe('dep-it');

    component.employeeForm.controls.address.setValue('Sousse');
    component.saveEmployee();

    const request = http.expectOne(
      (req) => req.method === 'PATCH' && req.url === `${API_URL}/employees/emp-1`,
    );
    expect(request.request.body.address).toBe('Sousse');
    expect(request.request.body.status).toBe('ACTIVE');
    expect('roleId' in request.request.body).toBeFalse();
    expect('username' in request.request.body).toBeFalse();
  });
});
