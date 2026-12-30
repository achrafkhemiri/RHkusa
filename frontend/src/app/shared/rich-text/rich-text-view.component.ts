import { Component, computed, ElementRef, inject, input, ViewEncapsulation } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { highlightRichText } from './rich-text';

/** Lecture d'un contenu riche nettoyé, avec la recherche surlignée. */
@Component({
  selector: 'app-rich-text-view',
  styleUrl: './rich-content.scss',
  encapsulation: ViewEncapsulation.None,
  template: `<div class="rich-content" [innerHTML]="rendered().html"></div>`,
})
export class RichTextViewComponent {
  private readonly domSanitizer = inject(DomSanitizer);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly html = input('');
  readonly query = input('');

  private readonly highlighted = computed(() => highlightRichText(this.html(), this.query()));
  /** Le HTML est nettoyé par liste blanche (highlightRichText) avant d'être affiché tel quel. */
  readonly rendered = computed(() => ({
    html: this.domSanitizer.bypassSecurityTrustHtml(this.highlighted().html),
  }));
  readonly matchCount = computed(() => this.highlighted().count);

  /** Fait défiler jusqu'à l'occurrence n (0 = la première) et la met en évidence. */
  showMatch(index: number): void {
    const marks = Array.from(
      this.host.nativeElement.querySelectorAll<HTMLElement>('mark.search-hit'),
    );
    marks.forEach((mark, position) => mark.classList.toggle('is-current', position === index));
    marks[index]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}
