import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { pager } from './pagination';

describe('pager', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] }));

  it('découpe la liste en pages de 10 et revient à la page 1 quand la liste change', () => {
    TestBed.runInInjectionContext(() => {
      const rows = signal(Array.from({ length: 23 }, (_, index) => index + 1));
      const pages = pager(rows);

      expect(pages.pageCount()).toBe(3);
      expect(pages.items()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

      pages.page.set(3);
      expect(pages.items()).toEqual([21, 22, 23]);
      expect(pages.from()).toBe(21);
      expect(pages.to()).toBe(23);

      rows.set(rows().filter((value) => value % 2 === 0));
      expect(pages.current()).toBe(1);
      expect(pages.pageCount()).toBe(2);
    });
  });

  it('permet de choisir 5, 10 ou 15 lignes par page', () => {
    TestBed.runInInjectionContext(() => {
      const rows = signal(Array.from({ length: 23 }, (_, index) => index + 1));
      const pages = pager(rows);
      pages.page.set(2);

      pages.size.set(5);
      expect(pages.current()).toBe(1);
      expect(pages.pageCount()).toBe(5);
      expect(pages.items()).toEqual([1, 2, 3, 4, 5]);

      pages.size.set(15);
      expect(pages.pageCount()).toBe(2);
      expect(pages.items().length).toBe(15);
    });
  });
});
