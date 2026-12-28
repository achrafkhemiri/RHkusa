import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { API_URL } from '../../core/api';
import { formErrorInterceptor } from './form-error.interceptor';
import { FormErrorService } from './form-error.service';

describe('formErrorInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let report: jasmine.Spy;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withInterceptors([formErrorInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    report = spyOn(TestBed.inject(FormErrorService), 'reportServerError');
  });
  afterEach(() => backend.verify());

  it('signale un enregistrement refusé (valeur déjà utilisée, données invalides)', () => {
    http.post(`${API_URL}/employees`, {}).subscribe({ error: () => undefined });
    backend
      .expectOne(`${API_URL}/employees`)
      .flush(
        { message: 'Ce numéro CIN est déjà utilisé.' },
        { status: 409, statusText: 'Conflict' },
      );
    expect(report).toHaveBeenCalledWith('Ce numéro CIN est déjà utilisé.');
  });

  it('ignore les lectures, les erreurs de session ou du serveur, et la connexion', () => {
    http.get(`${API_URL}/employees`).subscribe({ error: () => undefined });
    backend.expectOne(`${API_URL}/employees`).flush({}, { status: 400, statusText: 'Bad Request' });
    http.post(`${API_URL}/employees`, {}).subscribe({ error: () => undefined });
    backend
      .expectOne(`${API_URL}/employees`)
      .flush({}, { status: 500, statusText: 'Server Error' });
    http.post(`${API_URL}/auth/login`, {}).subscribe({ error: () => undefined });
    backend
      .expectOne(`${API_URL}/auth/login`)
      .flush({}, { status: 400, statusText: 'Bad Request' });
    expect(report).not.toHaveBeenCalled();
  });
});
