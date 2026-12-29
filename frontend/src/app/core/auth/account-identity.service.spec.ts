import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { API_URL } from '../api';
import { AccountEventsService } from './account-events.service';
import { AccountIdentityService } from './account-identity.service';
import { AuthService } from './auth.service';

describe('AccountIdentityService', () => {
  const user = signal<{ id: string } | null>({ id: 'u1' });

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { user } },
      ],
    });
  });

  it('charge le nom, la photo de l’employé, le nom et le logo de son entreprise', async () => {
    const service = TestBed.inject(AccountIdentityService);
    const http = TestBed.inject(HttpTestingController);
    TestBed.tick();
    http.expectOne(`${API_URL}/account/identity`).flush({
      employee: { firstName: 'Sirine', lastName: 'Chabchoub', hasPhoto: true },
      company: { id: 'c1', name: 'Kusa', hasLogo: true },
    });
    http.expectOne((req) => req.url === `${API_URL}/account/photo`).flush(new Blob(['p']));
    http.expectOne((req) => req.url === `${API_URL}/account/company-logo`).flush(new Blob(['l']));
    expect(service.identity()?.company?.name).toBe('Kusa');
    expect(service.photoUrl()).not.toBeNull();
    expect(service.logoUrl()).not.toBeNull();

    // Photo modifiée ailleurs : l'identité est relue.
    TestBed.inject(AccountEventsService).identityChanged();
    http.expectOne(`${API_URL}/account/identity`).flush({ employee: null, company: null });
    expect(service.photoUrl()).toBeNull();
    http.verify();
  });
});
