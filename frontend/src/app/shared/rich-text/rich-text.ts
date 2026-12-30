/**
 * Contenu riche des fiches fonctionnelles : nettoyage (saisie, collage depuis Word, un PDF ou
 * le web, affichage), texte brut, surlignage de la recherche et impression / PDF.
 * Liste blanche : ce qui n'y figure pas est retiré (le texte des balises inconnues reste).
 */

const ALLOWED_TAGS = new Set([
  'P',
  'BR',
  'H1',
  'H2',
  'H3',
  'H4',
  'STRONG',
  'B',
  'EM',
  'I',
  'U',
  'S',
  'STRIKE',
  'SUB',
  'SUP',
  'SPAN',
  'DIV',
  'BLOCKQUOTE',
  'UL',
  'OL',
  'LI',
  'TABLE',
  'THEAD',
  'TBODY',
  'TFOOT',
  'TR',
  'TD',
  'TH',
  'COLGROUP',
  'COL',
  'CAPTION',
  'A',
  'HR',
  'PRE',
  'CODE',
  'MARK',
  'FONT',
]);

/** Retirées avec leur contenu. */
const DROPPED_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'NOSCRIPT',
  'TEMPLATE',
  'TITLE',
  'HEAD',
  'META',
  'LINK',
  'SVG',
  'MATH',
  'XML',
  'SELECT',
  'TEXTAREA',
  'BUTTON',
  'INPUT',
  'IMG',
  'VIDEO',
  'AUDIO',
  'CANVAS',
  'FORM',
]);

const ALLOWED_STYLES = [
  'color',
  'background-color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-decoration',
  'text-decoration-line',
  'text-align',
  'margin-left',
  'padding-left',
  'text-indent',
  'line-height',
  'vertical-align',
  'list-style-type',
  'border',
  'border-collapse',
  'width',
];

const SAFE_URL = /^(https?:|mailto:|#)/i;
const UNSAFE_STYLE_VALUE = /url\s*\(|expression|javascript:|[<>"]/i;

/** Couleurs « automatiques » de Word et du navigateur : inutiles, retirées. */
function isDefaultValue(name: string, value: string): boolean {
  const normalized = value.replace(/\s+/g, '').toLowerCase();
  if (name === 'color')
    return normalized === 'windowtext' || normalized === 'black' || normalized === 'rgb(0,0,0)';
  if (name === 'background-color')
    return (
      normalized === 'transparent' ||
      normalized === 'rgba(0,0,0,0)' ||
      normalized === 'white' ||
      normalized === 'rgb(255,255,255)'
    );
  return false;
}

function cleanStyle(element: HTMLElement): string {
  const kept: string[] = [];
  for (const name of ALLOWED_STYLES) {
    const value = element.style.getPropertyValue(name).trim();
    if (!value || UNSAFE_STYLE_VALUE.test(value) || isDefaultValue(name, value)) continue;
    kept.push(`${name}: ${value}`);
  }
  return kept.join('; ');
}

function cleanElement(source: Element, target: Document): Node | null {
  const tag = source.tagName.toUpperCase();
  if (DROPPED_TAGS.has(tag) || source.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
    // Balises Office (o:p, w:…) : leur texte reste, sauf les blocs de données.
    if (source.tagName.includes(':') && !DROPPED_TAGS.has(tag))
      return cleanChildren(source, target);
    return null;
  }
  if (!ALLOWED_TAGS.has(tag)) return cleanChildren(source, target);

  const element = target.createElement(tag.toLowerCase());
  const style = cleanStyle(source as HTMLElement);
  if (style) element.setAttribute('style', style);
  if ((tag === 'TD' || tag === 'TH') && source instanceof HTMLTableCellElement) {
    if (source.colSpan > 1) element.setAttribute('colspan', String(Math.min(source.colSpan, 999)));
    if (source.rowSpan > 1) element.setAttribute('rowspan', String(Math.min(source.rowSpan, 999)));
  }
  if (tag === 'A') {
    const href = source.getAttribute('href')?.trim() ?? '';
    if (SAFE_URL.test(href)) {
      element.setAttribute('href', href);
      element.setAttribute('rel', 'noopener noreferrer');
      element.setAttribute('target', '_blank');
    }
  }
  if (tag === 'FONT') {
    const color = source.getAttribute('color');
    const face = source.getAttribute('face');
    if (color && /^#?\w+$/.test(color)) element.setAttribute('color', color);
    if (face && /^[\w ,'-]+$/.test(face)) element.setAttribute('face', face);
  }
  for (const child of Array.from(source.childNodes)) {
    const cleaned = cleanNode(child, target);
    if (cleaned) element.appendChild(cleaned);
  }
  return element;
}

function cleanChildren(source: Element, target: Document): DocumentFragment {
  const fragment = target.createDocumentFragment();
  for (const child of Array.from(source.childNodes)) {
    const cleaned = cleanNode(child, target);
    if (cleaned) fragment.appendChild(cleaned);
  }
  return fragment;
}

function cleanNode(node: Node, target: Document): Node | null {
  if (node.nodeType === Node.TEXT_NODE) return target.createTextNode(node.textContent ?? '');
  if (node.nodeType === Node.ELEMENT_NODE) return cleanElement(node as Element, target);
  return null; // commentaires (dont les blocs conditionnels de Word), instructions…
}

/** Paragraphe de liste Word : niveau et type (puces ou numéros), sinon null. */
function wordListItem(paragraph: Element): { level: number; ordered: boolean } | null {
  const style = paragraph.getAttribute('style') ?? '';
  if (!/mso-list\s*:/i.test(style) || /mso-list\s*:\s*ignore/i.test(style)) return null;
  const level = Number(/level(\d+)/i.exec(style)?.[1] ?? 1);
  const marker = Array.from(paragraph.querySelectorAll('span')).find((span) =>
    /mso-list\s*:\s*ignore/i.test(span.getAttribute('style') ?? ''),
  );
  const markerText = (marker?.textContent ?? '').replace(/\s+/g, '');
  marker?.remove();
  return { level, ordered: /^(\d+|[a-z]|[ivxlc]+)[.)]$/i.test(markerText) };
}

/** Les paragraphes de liste collés depuis Word deviennent de vraies listes (imbriquées). */
function convertWordLists(body: HTMLElement): void {
  const doc = body.ownerDocument;
  for (const paragraph of Array.from(body.querySelectorAll('p'))) {
    if (!paragraph.isConnected) continue;
    const first = wordListItem(paragraph);
    if (!first) continue;
    const root = doc.createElement(first.ordered ? 'ol' : 'ul');
    paragraph.before(root);
    const stack: { level: number; list: HTMLElement }[] = [{ level: first.level, list: root }];
    let current: Element | null = paragraph;
    let item = first;
    while (current) {
      const next: Element | null = current.nextElementSibling;
      while (stack.length > 1 && item.level < stack[stack.length - 1].level) stack.pop();
      let top = stack[stack.length - 1];
      if (item.level > top.level) {
        const nested = doc.createElement(item.ordered ? 'ol' : 'ul');
        (top.list.lastElementChild ?? top.list).appendChild(nested);
        top = { level: item.level, list: nested };
        stack.push(top);
      }
      const li = doc.createElement('li');
      li.append(...Array.from(current.childNodes));
      top.list.appendChild(li);
      current.remove();
      const following = next && next.tagName === 'P' ? wordListItem(next) : null;
      if (!following) break;
      current = next;
      item = following;
    }
  }
}

/** HTML nettoyé (liste blanche). */
export function sanitizeRichText(html: string): string {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  convertWordLists(parsed.body);
  const output = document.implementation.createHTMLDocument('');
  const root = output.createElement('div');
  root.appendChild(cleanChildren(parsed.body, output));
  return root.innerHTML.trim();
}

/** Texte collé sans mise en forme : paragraphes et sauts de ligne conservés. */
export function plainTextToHtml(text: string): string {
  const escape = (value: string) =>
    value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${escape(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

/** Texte brut (recherche, contenu vide ?). */
export function richTextPlain(html: string): string {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  return (parsed.body.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** Le contenu a-t-il autre chose que des espaces (texte, tableau, ligne) ? */
export function hasRichContent(html: string): boolean {
  return Boolean(richTextPlain(html)) || /<(table|hr)\b/i.test(html);
}

/** Minuscules sans accents, pour chercher « procedure » dans « Procédure ». */
export function foldText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Contenu nettoyé, avec les occurrences de la recherche entourées de <mark>. */
export function highlightRichText(html: string, query: string): { html: string; count: number } {
  const clean = sanitizeRichText(html);
  const needle = foldText(query.trim());
  if (!needle) return { html: clean, count: 0 };
  const doc = new DOMParser().parseFromString(`<div>${clean}</div>`, 'text/html');
  const root = doc.body.firstElementChild as HTMLElement;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  let count = 0;
  for (const text of texts) {
    const value = text.data;
    const folded = foldText(value);
    // La forme repliée garde la longueur du texte (accents retirés un par un) : mêmes positions.
    if (folded.length !== value.length || !folded.includes(needle)) continue;
    const fragment = doc.createDocumentFragment();
    let from = 0;
    for (let index = folded.indexOf(needle); index >= 0; index = folded.indexOf(needle, from)) {
      if (index > from) fragment.appendChild(doc.createTextNode(value.slice(from, index)));
      const mark = doc.createElement('mark');
      mark.className = 'search-hit';
      mark.textContent = value.slice(index, index + needle.length);
      fragment.appendChild(mark);
      from = index + needle.length;
      count++;
    }
    if (from < value.length) fragment.appendChild(doc.createTextNode(value.slice(from)));
    text.replaceWith(fragment);
  }
  return { html: root.innerHTML, count };
}

/** Mise en page imprimée (et « Enregistrer en PDF ») d'une fiche. */
const PRINT_STYLES = `
  @page { margin: 18mm 16mm; }
  * { box-sizing: border-box; }
  body { color: #1f2937; font: 11pt/1.55 'Segoe UI', Roboto, Arial, sans-serif; margin: 0; }
  header { border-bottom: 2px solid #1d4ed8; margin-bottom: 14pt; padding-bottom: 8pt; }
  header small { color: #6b7280; display: block; font-size: 8.5pt; letter-spacing: .06em; text-transform: uppercase; }
  header h1 { font-size: 18pt; margin: 3pt 0 2pt; }
  header p { color: #4b5563; margin: 0; }
  .meta { color: #6b7280; font-size: 8.5pt; margin-top: 4pt; }
  h1, h2, h3, h4 { break-after: avoid; line-height: 1.25; }
  h2 { font-size: 14pt; margin: 14pt 0 6pt; }
  h3 { font-size: 12pt; margin: 12pt 0 5pt; }
  table { border-collapse: collapse; margin: 8pt 0; width: 100%; }
  td, th { border: 1px solid #cbd5e1; padding: 4pt 6pt; vertical-align: top; }
  th { background: #f1f5f9; }
  tr { break-inside: avoid; }
  a { color: #1d4ed8; }
  mark { background: transparent; color: inherit; }
`;

export interface PrintableSheet {
  code: string;
  title: string;
  summary?: string | null;
  category: { name: string };
  version: number;
  updatedAt: string;
  contentHtml: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Document complet à imprimer. */
export function printableSheetHtml(sheet: PrintableSheet): string {
  const updated = new Date(sheet.updatedAt).toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${escapeHtml(`${sheet.code} — ${sheet.title}`)}</title><style>${PRINT_STYLES}</style></head><body>
<header><small>${escapeHtml(sheet.category.name)} · ${escapeHtml(sheet.code)}</small><h1>${escapeHtml(sheet.title)}</h1>${
    sheet.summary ? `<p>${escapeHtml(sheet.summary)}</p>` : ''
  }<div class="meta">Version ${sheet.version} · mise à jour le ${escapeHtml(updated)}</div></header>
<main>${sanitizeRichText(sheet.contentHtml)}</main></body></html>`;
}

/** Imprime la fiche dans un cadre caché ; la boîte d'impression propose « Enregistrer en PDF ». */
export function printSheet(sheet: PrintableSheet): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText =
    'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  const view = frame.contentWindow;
  const doc = frame.contentDocument;
  if (!view || !doc) {
    frame.remove();
    return;
  }
  doc.open();
  doc.write(printableSheetHtml(sheet));
  doc.close();
  const cleanup = () => setTimeout(() => frame.remove(), 500);
  view.addEventListener('afterprint', cleanup, { once: true });
  setTimeout(() => {
    view.focus();
    view.print();
    // Certains navigateurs n'émettent pas « afterprint » : on retire le cadre plus tard.
    setTimeout(cleanup, 60_000);
  }, 50);
}
