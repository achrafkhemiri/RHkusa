import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ToastStackComponent } from './toast-stack.component';
import { ToastService } from './toast.service';

describe('ToastStackComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ToastStackComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();
  });

  afterEach(() => TestBed.inject(ToastService).clear());

  it('affiche la notification en haut à droite sans fenêtre modale, puis la ferme au clic', async () => {
    const fixture = TestBed.createComponent(ToastStackComponent);
    const service = TestBed.inject(ToastService);
    await fixture.whenStable();
    const stack = fixture.nativeElement.querySelector('.toast-stack') as HTMLElement;
    expect(stack.matches(':popover-open')).toBeFalse();

    service.show({ kind: 'delete', title: 'Suppression réussie' });
    await fixture.whenStable();
    expect(stack.matches(':popover-open')).toBeTrue();
    expect(fixture.nativeElement.querySelector('dialog')).toBeNull();
    const toast = stack.querySelector('.toast') as HTMLElement;
    expect(toast.classList).toContain('toast-delete');
    expect(toast.textContent).toContain('Suppression réussie');
    expect(toast.textContent).toContain('L’élément a été supprimé avec succès.');
    const box = toast.getBoundingClientRect();
    expect(box.right).toBeGreaterThan(window.innerWidth - 40);
    expect(box.top).toBeLessThan(40);

    (stack.querySelector('.toast-close') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(stack.querySelector('.toast-slot')?.classList).toContain('is-leaving');
  });
});
