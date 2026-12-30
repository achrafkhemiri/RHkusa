import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { API_URL } from '../../../core/api';
import { LeaveType } from '../../../core/leaves/leaves-api.service';
import { accrualRuleLabel, formatDays, fullYearDays } from './leave-accrual-format';
import { LeaveTypeSettingsComponent } from './leave-type-settings.component';

const TYPES_URL = `${API_URL}/leaves/types`;

const ANNUAL: LeaveType = {
  id: 'type-annual',
  code: 'ANNUAL',
  name: 'Congé annuel',
  isPaid: true,
  tracksBalance: true,
  isActive: true,
  accrualMethod: 'MANUAL',
  accrualDays: 0,
  accrueAtPeriodStart: true,
  prorateOnHire: true,
  maxDaysPerYear: null,
  carryOverMaxDays: null,
};

describe('LeaveTypeSettingsComponent', () => {
  let fixture: ComponentFixture<LeaveTypeSettingsComponent>;
  let component: LeaveTypeSettingsComponent;
  let http: HttpTestingController;
  let changed: number;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [LeaveTypeSettingsComponent],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(LeaveTypeSettingsComponent);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.componentRef.setInput('types', [ANNUAL]);
    changed = 0;
    component.changed.subscribe(() => (changed += 1));
    fixture.detectChanges();
    await fixture.whenStable();
  });

  afterEach(() => http.verify());

  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';

  it('crée un type maladie à 3 jours par an', async () => {
    component.form.patchValue({
      name: 'Congé maladie',
      accrualMethod: 'ANNUAL',
      accrualDays: 3,
      accrueAtPeriodStart: true,
    });
    await fixture.whenStable();
    expect(component.preview()).toContain('3 j au début de chaque année');
    // Le code n'est plus saisi : aperçu du code automatique (ANNUAL ne compte pas).
    expect(component.displayCode()).toBe('CONG-001');

    component.save();
    const request = http.expectOne(TYPES_URL);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      name: 'Congé maladie',
      description: '',
      isPaid: true,
      tracksBalance: true,
      accrualMethod: 'ANNUAL',
      accrualDays: 3,
      accrueAtPeriodStart: true,
      prorateOnHire: true,
      maxDaysPerYear: null,
      carryOverMaxDays: null,
      carryOverEnabled: false,
      prorateOpeningPeriod: false,
      balanceDeadlineDay: null,
      balanceDeadlineMonth: null,
      reminderDaysBefore: null,
      companyId: null,
    });
    request.flush({ ...ANNUAL, id: 'type-sick' });

    expect(changed).toBe(1);
    expect(component.success()).toContain('Congé maladie');
    expect(component.success()).toContain('ANNUAL');
  });

  it('passe le congé annuel à 2,2 jours par mois avec report de 5 jours', async () => {
    component.edit(ANNUAL);
    expect(component.displayCode()).toBe('ANNUAL');
    component.form.patchValue({
      accrualMethod: 'MONTHLY',
      accrualDays: 2.2,
      accrueAtPeriodStart: false,
      carryOver: true,
      carryOverMaxDays: 5,
    });
    await fixture.whenStable();

    expect(component.method()).toBe('MONTHLY');
    expect(component.preview()).toContain('26,4 j sur une année complète');
    expect(text()).toContain('Jours acquis par mois');

    component.save();
    const request = http.expectOne(`${TYPES_URL}/type-annual`);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual(
      jasmine.objectContaining({
        accrualMethod: 'MONTHLY',
        accrualDays: 2.2,
        accrueAtPeriodStart: false,
        carryOverMaxDays: 5,
        maxDaysPerYear: null,
      }),
    );
    request.flush(ANNUAL);
    expect(component.editing()).toBeNull();
  });

  it('report sans maximum (tout le reliquat) et prorata du mois d’initialisation', async () => {
    component.edit(ANNUAL);
    component.form.patchValue({
      accrualMethod: 'MONTHLY',
      accrualDays: 1.5,
      carryOver: true,
      carryOverMaxDays: null,
      prorateOpeningPeriod: true,
    });
    await fixture.whenStable();

    expect(component.ruleError()).toBe('');
    expect(component.preview()).toContain('report de tout le reliquat');
    expect(text()).toContain('Vide : tout le reliquat est reporté.');
    expect(text()).toContain('7/30 × 1,5 j = 0,35 j');

    component.save();
    const request = http.expectOne(`${TYPES_URL}/type-annual`);
    expect(request.request.body).toEqual(
      jasmine.objectContaining({ carryOverEnabled: true, carryOverMaxDays: null, prorateOpeningPeriod: true }),
    );
    request.flush(ANNUAL);
  });

  it('ancien type avec un maximum : le report reste activé à l’ouverture', () => {
    component.edit({ ...ANNUAL, accrualMethod: 'MONTHLY', accrualDays: 1.5, carryOverMaxDays: 5 });
    expect(component.form.controls.carryOver.value).toBeTrue();
    component.edit({ ...ANNUAL, accrualMethod: 'MONTHLY', accrualDays: 1.5, carryOverEnabled: true, carryOverMaxDays: null });
    expect(component.form.controls.carryOver.value).toBeTrue();
    expect(component.form.controls.carryOverMaxDays.value).toBeNull();
  });

  it('bloque une règle automatique sans jours', async () => {
    component.form.patchValue({ name: 'Test', accrualMethod: 'MONTHLY', accrualDays: 0 });
    await fixture.whenStable();

    component.save();

    http.expectNone(TYPES_URL);
    expect(component.error()).toContain('supérieur à 0');
  });

  it('un type sans solde est envoyé en manuel', async () => {
    component.form.patchValue({ name: 'Sans solde', tracksBalance: false, isPaid: false });
    await fixture.whenStable();
    expect(component.isAutomatic()).toBeFalse();

    component.save();
    const request = http.expectOne(TYPES_URL);
    expect(request.request.body).toEqual(
      jasmine.objectContaining({ tracksBalance: false, accrualMethod: 'MANUAL', accrualDays: 0 }),
    );
    request.flush({ ...ANNUAL, id: 'type-unpaid' });
  });

  it('en manuel, envoie le droit annuel saisi pour chaque employé', async () => {
    component.form.patchValue({ name: 'Annuel', accrualMethod: 'MANUAL', manualDays: 26 });
    await fixture.whenStable();

    component.save();
    const request = http.expectOne(TYPES_URL);
    expect(request.request.body).toEqual(
      jasmine.objectContaining({ tracksBalance: true, accrualMethod: 'MANUAL', accrualDays: 26 }),
    );
    request.flush({ ...ANNUAL, id: 'type-annual2', accrualDays: 26 });
  });

  it('affiche le message de l’API en cas d’erreur', () => {
    component.form.patchValue({ name: 'Doublon', accrualMethod: 'MONTHLY', accrualDays: 1.5 });
    component.save();
    http
      .expectOne(TYPES_URL)
      .flush({ message: 'A leave type with this code already exists' }, { status: 409, statusText: 'Conflict' });

    expect(component.error()).toContain('already exists');
    expect(component.saving()).toBeFalse();
    expect(changed).toBe(0);
  });

  it('fixe une date limite du solde et un rappel automatique des RH', async () => {
    component.edit(ANNUAL);
    component.form.patchValue({ hasDeadline: true, deadlineDay: 31, deadlineMonth: 3, hasReminder: true, reminderDaysBefore: 15 });
    await fixture.whenStable();

    expect(component.deadlinePreview()).toContain('à prendre avant le 31 mars');
    expect(component.deadlinePreview()).toContain('alerte 15 j avant');
    expect(text()).toContain('Échéance du solde');

    component.save();
    const request = http.expectOne(`${TYPES_URL}/type-annual`);
    expect(request.request.body).toEqual(
      jasmine.objectContaining({ balanceDeadlineDay: 31, balanceDeadlineMonth: 3, reminderDaysBefore: 15 }),
    );
    request.flush(ANNUAL);
  });

  it('refuse une date limite qui n’existe pas', async () => {
    component.edit(ANNUAL);
    component.form.patchValue({ hasDeadline: true, deadlineDay: 31, deadlineMonth: 4 });
    await fixture.whenStable();

    component.save();

    http.expectNone(`${TYPES_URL}/type-annual`);
    expect(component.error()).toContain('n’existe pas');
  });
  it('dans l’onglet d’une entreprise, modifie un type commun pour cette entreprise seulement', async () => {
    fixture.componentRef.setInput('companyId', 'co-a');
    fixture.componentRef.setInput('companyName', 'Alpha');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(component.ownTypes()).toEqual([]);
    expect(component.commonTypes().map((type) => type.id)).toEqual(['type-annual']);

    component.edit(component.commonTypes()[0]);
    expect(component.editingCommon()).toBeTrue();
    component.form.controls.name.setValue('Congé annuel Alpha');
    component.save();

    const request = http.expectOne(`${TYPES_URL}/type-annual/companies/co-a`);
    expect(request.request.method).toBe('PUT');
    expect(request.request.body.name).toBe('Congé annuel Alpha');
    request.flush({ id: 's1', leaveTypeId: 'type-annual', companyId: 'co-a' });
    expect(changed).toBe(1);
    expect(component.success()).toContain('Alpha');
  });

  it('affiche la règle personnalisée de l’entreprise et permet de revenir à la règle commune', () => {
    fixture.componentRef.setInput('types', [
      {
        ...ANNUAL,
        companySettings: [
          { ...ANNUAL, id: 's1', leaveTypeId: 'type-annual', companyId: 'co-a', name: 'Annuel Alpha', accrualMethod: 'MANUAL', accrualDays: 30 },
        ],
      },
    ]);
    fixture.componentRef.setInput('companyId', 'co-a');
    fixture.detectChanges();
    const [common] = component.commonTypes();
    expect(common.name).toBe('Annuel Alpha');
    expect(component.isCustomized(common)).toBeTrue();
  });
});

describe('leave-accrual-format', () => {
  it('formate les jours et résume la règle', () => {
    expect(formatDays(1.5)).toBe('1,5 j');
    expect(accrualRuleLabel({ ...ANNUAL, accrualMethod: 'MONTHLY', accrualDays: 2.2 })).toBe('2,2 j / mois');
    expect(accrualRuleLabel({ ...ANNUAL, accrualMethod: 'ANNUAL', accrualDays: 3 })).toBe('3 j / an');
    expect(accrualRuleLabel(ANNUAL)).toBe('Saisie manuelle');
    expect(accrualRuleLabel({ ...ANNUAL, accrualDays: 26 })).toBe('Manuel · 26 j / an');
    expect(accrualRuleLabel({ ...ANNUAL, tracksBalance: false })).toBe('Sans solde');
  });

  it('calcule une année complète avec plafond', () => {
    const rule = { ...ANNUAL, accrualMethod: 'MONTHLY' as const, accrualDays: 1.5, maxDaysPerYear: null, carryOverMaxDays: null };
    expect(fullYearDays(rule as Required<LeaveType>)).toBe(18);
    expect(fullYearDays({ ...rule, maxDaysPerYear: 15 } as Required<LeaveType>)).toBe(15);
  });

});
