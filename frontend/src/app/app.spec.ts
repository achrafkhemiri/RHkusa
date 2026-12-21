import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { App } from './app';
import { AuthService } from './core/auth/auth.service';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideRouter([])],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render the application outlet while logged out', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('router-outlet')).toBeTruthy();
  });

  function sidebarFor(permissions: string[]): string[] {
    TestBed.overrideProvider(AuthService, {
      useValue: {
        user: signal({ email: 'admin@kusa.local', roleNames: [], mustChangePassword: false, permissions }),
        accessToken: signal('token'),
      },
    });
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('nav a')).map(
      (link) => (link.textContent ?? '').trim(),
    );
  }

  it('montre « Configuration » dans la barre latérale à l’administrateur', () => {
    expect(sidebarFor(['config.manage', 'role.read']).some((label) => label.includes('Configuration'))).toBeTrue();
  });

  it('cache « Configuration » aux comptes sans config.manage', () => {
    expect(sidebarFor(['role.read']).some((label) => label.includes('Configuration'))).toBeFalse();
  });
});
