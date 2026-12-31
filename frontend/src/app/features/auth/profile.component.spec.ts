import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { API_URL } from '../../core/api';
import { AuthService } from '../../core/auth/auth.service';
import { ProfileComponent } from './profile.component';

const USER = {
  id: 'u-1',
  email: 'employe@example.com',
  roles: ['DEVELOPPEUR'],
  roleNames: ['Développeur'],
  permissions: [],
  mustChangePassword: true,
};

describe('ProfileComponent — changement de mot de passe', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let component: ProfileComponent;
  let http: HttpTestingController;
  let router: Router;
  let auth: AuthService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProfileComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    }).compileComponents();

    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    // Session ouverte avec le mot de passe par défaut.
    auth.login({ identifier: 'employe', password: '123456789123' }).subscribe();
    http
      .expectOne(`${API_URL}/auth/login`)
      .flush({ accessToken: 'jeton-1', user: USER });

    fixture = TestBed.createComponent(ProfileComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(`${API_URL}/auth/account`).flush({
      username: 'employe',
      email: USER.email,
      firstName: null,
      lastName: null,
      hasEmployee: true,
      canEdit: false,
    });
    await fixture.whenStable();
  });

  afterEach(() => http.verify());

  it('montre le nom d’utilisateur ; un employé ne modifie pas ses identifiants ici', () => {
    fixture.detectChanges();
    const page = fixture.nativeElement as HTMLElement;
    expect(page.textContent).toContain('employe');
    expect(page.querySelector('.credentials')).toBeNull();
  });

  it('avertit tant que le mot de passe par défaut est conservé', () => {
    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('.notice.warning')?.textContent).toContain('mot de passe par défaut');
    expect(page.textContent).toContain('Développeur');
  });

  it('coche les règles du nouveau mot de passe au fil de la saisie', () => {
    expect(component.checks().every((check) => !check.ok)).toBeTrue();
    component.form.setValue({
      currentPassword: '123456789123',
      newPassword: 'NouveauMotDePasse1',
      confirmPassword: 'NouveauMotDePasse1',
    });
    expect(component.checks().map((check) => check.ok)).toEqual([true, true, true]);
    component.form.controls.newPassword.setValue('123456789123');
    expect(component.checks().map((check) => check.ok)).toEqual([true, false, false]);
    expect(component.initials()).toBe('EM');
  });

  it('refuse un mot de passe trop court ou une confirmation différente', () => {
    component.form.setValue({ currentPassword: 'a', newPassword: 'court', confirmPassword: 'court' });
    expect(component.form.invalid).toBeTrue();
    component.form.setValue({
      currentPassword: '123456789123',
      newPassword: 'NouveauMotDePasse1',
      confirmPassword: 'Autre',
    });
    expect(component.form.hasError('mismatch')).toBeTrue();
    component.submit();
    http.expectNone(`${API_URL}/auth/change-password`);
  });

  it('change le mot de passe, renouvelle la session et redirige vers l’accueil', () => {
    component.form.setValue({
      currentPassword: '123456789123',
      newPassword: 'NouveauMotDePasse1',
      confirmPassword: 'NouveauMotDePasse1',
    });
    component.submit();

    const request = http.expectOne(`${API_URL}/auth/change-password`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      currentPassword: '123456789123',
      newPassword: 'NouveauMotDePasse1',
    });
    request.flush({ accessToken: 'jeton-2', user: { ...USER, mustChangePassword: false } });

    expect(auth.accessToken()).toBe('jeton-2');
    expect(auth.user()?.mustChangePassword).toBeFalse();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('affiche une erreur claire si le mot de passe actuel est faux', () => {
    component.form.setValue({
      currentPassword: 'faux',
      newPassword: 'NouveauMotDePasse1',
      confirmPassword: 'NouveauMotDePasse1',
    });
    component.submit();
    http
      .expectOne(`${API_URL}/auth/change-password`)
      .flush({ message: 'Unauthorized' }, { status: 401, statusText: 'Unauthorized' });

    expect(component.error()).toBe('Le mot de passe actuel est incorrect.');
    expect(component.saving()).toBeFalse();
  });
});

describe('ProfileComponent — identifiants du super administrateur', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let component: ProfileComponent;
  let http: HttpTestingController;
  let auth: AuthService;
  const ACCOUNT = {
    username: 'admin',
    email: 'achraf@kusa.tn',
    firstName: null,
    lastName: null,
    hasEmployee: false,
    canEdit: true,
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProfileComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    }).compileComponents();

    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
    auth.login({ identifier: 'admin', password: 'secret' }).subscribe();
    http.expectOne(`${API_URL}/auth/login`).flush({
      accessToken: 'jeton-1',
      user: { ...USER, email: ACCOUNT.email, roles: ['ADMIN'], roleNames: ['Super administrateur'], mustChangePassword: false },
    });

    fixture = TestBed.createComponent(ProfileComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(`${API_URL}/auth/account`).flush(ACCOUNT);
    await fixture.whenStable();
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  it('le nom affiché seul s’enregistre sans mot de passe', () => {
    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('.credentials h2')?.textContent).toContain('Identifiants de connexion');
    component.accountForm.patchValue({ firstName: 'Achraf', lastName: 'Khemiri' });
    fixture.detectChanges();
    expect(component.identifiersChanged()).toBeFalse();
    expect(page.querySelector('#account-password')).toBeNull();

    component.saveAccount();
    const request = http.expectOne(`${API_URL}/auth/account`);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ firstName: 'Achraf', lastName: 'Khemiri' });
    request.flush({ ...ACCOUNT, firstName: 'Achraf', lastName: 'Khemiri' });

    expect(component.displayName()).toBe('Achraf Khemiri');
    expect(component.initials()).toBe('AK');
    expect(component.accountSuccess()).toBe('Votre profil a été enregistré.');
  });

  it('nom d’utilisateur et e-mail : mot de passe actuel exigé, session mise à jour', () => {
    component.accountForm.patchValue({ username: 'Achraf.Admin', email: 'Direction@Kusa.tn' });
    fixture.detectChanges();
    expect(component.identifiersChanged()).toBeTrue();
    expect((fixture.nativeElement as HTMLElement).querySelector('#account-password')).not.toBeNull();

    component.saveAccount();
    http.expectNone(`${API_URL}/auth/account`);
    expect(component.accountError()).toContain('mot de passe actuel');

    component.accountForm.patchValue({ currentPassword: 'secret' });
    component.saveAccount();
    const request = http.expectOne(`${API_URL}/auth/account`);
    expect(request.request.body).toEqual({
      username: 'achraf.admin',
      email: 'direction@kusa.tn',
      currentPassword: 'secret',
    });
    request.flush({ ...ACCOUNT, username: 'achraf.admin', email: 'direction@kusa.tn' });

    expect(auth.user()?.email).toBe('direction@kusa.tn');
    expect(component.accountForm.controls.currentPassword.value).toBe('');
    expect(component.accountSuccess()).toContain('prochaine connexion');
  });

  it('affiche le refus du serveur (identifiant déjà utilisé)', () => {
    component.accountForm.patchValue({ username: 'pris', currentPassword: 'secret' });
    component.saveAccount();
    http
      .expectOne(`${API_URL}/auth/account`)
      .flush({ message: 'Ce nom d’utilisateur est déjà utilisé.' }, { status: 409, statusText: 'Conflict' });
    expect(component.accountError()).toBe('Ce nom d’utilisateur est déjà utilisé.');
  });

  it('refuse un nom d’utilisateur invalide avant l’envoi', () => {
    component.accountForm.patchValue({ username: 'a b', currentPassword: 'secret' });
    component.saveAccount();
    http.expectNone(`${API_URL}/auth/account`);
    expect(component.accountForm.controls.username.touched).toBeTrue();
  });
});
