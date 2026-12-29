import { HttpClient, HttpContext, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { API_URL } from '../../core/api';
import { ToastService } from './toast.service';
import { SKIP_SUCCESS_TOAST, successInterceptor, successTextFor } from './success.interceptor';

describe('successInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let dialog: ToastService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withInterceptors([successInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    dialog = TestBed.inject(ToastService);
    spyOn(dialog, 'show');
  });
  afterEach(() => backend.verify());

  it('affiche une notification après une création ou une modification réussie', () => {
    http.post(`${API_URL}/employees`, {}).subscribe();
    backend.expectOne(`${API_URL}/employees`).flush({ id: 'e1' });
    http.patch(`${API_URL}/organization/companies/c1`, {}).subscribe();
    backend.expectOne(`${API_URL}/organization/companies/c1`).flush({ id: 'c1' });
    http.put(`${API_URL}/roles/r1/permissions`, {}).subscribe();
    backend.expectOne(`${API_URL}/roles/r1/permissions`).flush({});

    expect(dialog.show).toHaveBeenCalledWith({ kind: 'create', title: 'Création réussie' });
    expect(dialog.show).toHaveBeenCalledWith({ kind: 'update', title: 'Modification réussie' });
    expect(dialog.show).toHaveBeenCalledTimes(3);
  });

  it('affiche une notification après une suppression réussie, mais pas après un échec', () => {
    http.delete(`${API_URL}/employees/e1`).subscribe();
    backend.expectOne(`${API_URL}/employees/e1`).flush({});
    http.delete(`${API_URL}/roles/r1`).subscribe({ error: () => undefined });
    backend
      .expectOne(`${API_URL}/roles/r1`)
      .flush({ message: 'x' }, { status: 409, statusText: 'Conflict' });
    http.delete(`${API_URL}/notifications/n1`).subscribe();
    backend.expectOne(`${API_URL}/notifications/n1`).flush({});

    expect(dialog.show).toHaveBeenCalledOnceWith({ kind: 'delete', title: 'Suppression réussie' });
  });

  it('n’ouvre rien pour une lecture, un échec ou une requête technique', () => {
    http.get(`${API_URL}/employees`).subscribe();
    backend.expectOne(`${API_URL}/employees`).flush([]);
    http.post(`${API_URL}/employees`, {}).subscribe({ error: () => undefined });
    backend
      .expectOne(`${API_URL}/employees`)
      .flush({ message: 'x' }, { status: 409, statusText: 'Conflict' });
    for (const path of [
      '/auth/login',
      '/auth/refresh',
      '/auth/logout',
      '/notifications/read-all',
    ]) {
      http.post(`${API_URL}${path}`, {}).subscribe();
      backend.expectOne(`${API_URL}${path}`).flush({});
    }
    http
      .post(
        `${API_URL}/employees`,
        {},
        { context: new HttpContext().set(SKIP_SUCCESS_TOAST, true) },
      )
      .subscribe();
    backend.expectOne(`${API_URL}/employees`).flush({});

    expect(dialog.show).not.toHaveBeenCalled();
  });

  it('adapte le titre à l’opération', () => {
    expect(successTextFor('PATCH', `${API_URL}/leaves/requests/1/decision`).title).toBe(
      'Décision enregistrée',
    );
    expect(successTextFor('POST', `${API_URL}/projects/1/archive`).title).toBe(
      'Archivage effectué',
    );
    expect(successTextFor('POST', `${API_URL}/payroll/periods/1/calculate`).title).toBe(
      'Calcul effectué',
    );
    expect(successTextFor('POST', `${API_URL}/auth/change-password`).title).toBe(
      'Mot de passe modifié',
    );
    expect(successTextFor('POST', `${API_URL}/employees/1/photo`).kind).toBe('update');
    expect(successTextFor('POST', `${API_URL}/leaves/requests?x=1`).title).toBe('Création réussie');
    expect(successTextFor('DELETE', `${API_URL}/employees/1/photo`)).toEqual({
      kind: 'delete',
      title: 'Photo retirée',
      message: 'La photo a été retirée.',
    });
    expect(successTextFor('DELETE', `${API_URL}/organization/companies/1/logo`).title).toBe(
      'Logo retiré',
    );
    expect(successTextFor('DELETE', `${API_URL}/configuration/project-rules/c1`).title).toBe(
      'Configuration rétablie',
    );
    expect(successTextFor('DELETE', `${API_URL}/training/courses/1`)).toEqual({
      kind: 'delete',
      title: 'Suppression réussie',
    });
  });
});
