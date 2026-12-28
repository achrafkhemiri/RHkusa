import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import {
  FOCUS_HIGHLIGHT_CLASS,
  FOCUS_HIGHLIGHT_MS,
  FocusTargetDirective,
  FocusTargetService,
} from './focus-target';

@Component({
  imports: [FocusTargetDirective],
  template: `
    @for (row of rows(); track row) {
      <p [appFocusTarget]="[row, 'course-' + row]">{{ row }}</p>
    }
  `,
})
class HostComponent {
  readonly rows = signal(['a', 'b']);
}

@Component({ template: '' })
class EmptyComponent {}

describe('FocusTargetDirective', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([{ path: 'page', component: EmptyComponent }]),
      ],
    }).compileComponents();
  });

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it('surligne l’élément visé par ?focus=, le fait défiler puis retire le paramètre', async () => {
    await TestBed.inject(Router).navigateByUrl('/page?focus=course-b&x=1');
    const fixture = TestBed.createComponent(HostComponent);
    const scroll = spyOn(HTMLElement.prototype, 'scrollIntoView');
    await fixture.whenStable();

    const [first, second] = Array.from(
      fixture.nativeElement.querySelectorAll('p'),
    ) as HTMLElement[];
    expect(second.classList).toContain(FOCUS_HIGHLIGHT_CLASS);
    expect(first.classList).not.toContain(FOCUS_HIGHLIGHT_CLASS);

    await wait(400);
    // Seuls les appels sur cet élément (d'autres tests peuvent défiler en parallèle).
    expect(scroll.calls.all().filter((call) => call.object === second).length).toBe(1);
    expect(TestBed.inject(FocusTargetService).id()).toBeNull();
    expect(TestBed.inject(Router).url).toBe('/page?x=1');
    expect(FOCUS_HIGHLIGHT_MS).toBe(2_000);
  });

  it('surligne un élément affiché plus tard (données chargées, autre page du tableau)', async () => {
    await TestBed.inject(Router).navigateByUrl('/page?focus=c');
    const fixture = TestBed.createComponent(HostComponent);
    spyOn(HTMLElement.prototype, 'scrollIntoView');
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector(`.${FOCUS_HIGHLIGHT_CLASS}`)).toBeNull();

    fixture.componentInstance.rows.set(['a', 'b', 'c']);
    await fixture.whenStable();
    const highlighted = fixture.nativeElement.querySelector(
      `.${FOCUS_HIGHLIGHT_CLASS}`,
    ) as HTMLElement;
    expect(highlighted.textContent?.trim()).toBe('c');
  });
});
