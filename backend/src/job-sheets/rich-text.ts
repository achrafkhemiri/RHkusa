/**
 * Nettoyage du contenu riche d'une fiche fonctionnelle (défense en profondeur : le
 * navigateur nettoie déjà à la saisie et à l'affichage). Liste blanche de balises,
 * d'attributs et de propriétés de style ; le reste est retiré.
 */

/** Taille maximale du HTML d'une fiche (≈ 1 Mo). */
export const MAX_SHEET_HTML_LENGTH = 1_000_000;

const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'h1',
  'h2',
  'h3',
  'h4',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'strike',
  'sub',
  'sup',
  'span',
  'div',
  'blockquote',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'colgroup',
  'col',
  'caption',
  'a',
  'hr',
  'pre',
  'code',
  'mark',
  'font',
]);

/** Balises supprimées avec tout leur contenu. */
const DROPPED_WITH_CONTENT = [
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'noscript',
  'template',
  'title',
  'head',
  'svg',
  'math',
  'xml',
  'select',
  'textarea',
  'button',
];

const ALLOWED_STYLES = new Set([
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
]);

const SAFE_URL = /^(https?:|mailto:|#)/i;

function cleanStyle(style: string): string {
  return style
    .split(';')
    .map((declaration) => {
      const index = declaration.indexOf(':');
      if (index < 0) return '';
      const name = declaration.slice(0, index).trim().toLowerCase();
      const value = declaration.slice(index + 1).trim();
      if (!ALLOWED_STYLES.has(name) || !value) return '';
      if (/url\s*\(|expression|javascript:|[<>"]/i.test(value)) return '';
      return `${name}: ${value}`;
    })
    .filter(Boolean)
    .join('; ');
}

function attributeValue(raw: string): string {
  const value = raw.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&(?!(?:[a-z]+|#\d+|#x[0-9a-f]+);)/gi, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function cleanAttributes(tag: string, raw: string): string {
  const kept: string[] = [];
  const pattern =
    /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g;
  for (const match of raw.matchAll(pattern)) {
    const name = match[1].toLowerCase();
    const value = attributeValue(match[2] ?? '');
    if (name === 'style') {
      const style = cleanStyle(value);
      if (style) kept.push(`style="${escapeAttribute(style)}"`);
    } else if (
      (name === 'colspan' || name === 'rowspan') &&
      (tag === 'td' || tag === 'th') &&
      /^\d{1,3}$/.test(value)
    ) {
      kept.push(`${name}="${value}"`);
    } else if (name === 'href' && tag === 'a' && SAFE_URL.test(value)) {
      kept.push(`href="${escapeAttribute(value)}"`);
      kept.push('rel="noopener noreferrer"', 'target="_blank"');
    } else if (name === 'color' && tag === 'font' && /^#?[\w]+$/.test(value)) {
      kept.push(`color="${value}"`);
    } else if (name === 'face' && tag === 'font' && /^[\w ,'-]+$/.test(value)) {
      kept.push(`face="${escapeAttribute(value)}"`);
    }
  }
  return kept.length ? ` ${kept.join(' ')}` : '';
}

/** HTML nettoyé ; un texte sans balise reste du texte. */
export function sanitizeSheetHtml(html: string): string {
  let text = html.replace(/<!--[\s\S]*?(-->|$)/g, '');
  text = text.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  text = text.replace(/<![^>]*>|<\?[^>]*>/g, '');
  for (const tag of DROPPED_WITH_CONTENT) {
    text = text.replace(
      new RegExp(`<${tag}\\b[\\s\\S]*?(?:<\\/${tag}\\s*>|$)`, 'gi'),
      '',
    );
  }
  text = text.replace(
    /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:-]*)([^>]*)>/g,
    (_all, closing: string, rawTag: string, attributes: string) => {
      const tag = rawTag.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) return '';
      if (closing) return `</${tag}>`;
      return `<${tag}${cleanAttributes(tag, attributes)}>`;
    },
  );
  // Un « < » isolé qui ne forme pas de balise reste du texte.
  return text.replace(/<(?![a-z/])/gi, '&lt;').trim();
}

/** Texte brut d'un contenu riche (recherche, aperçu). */
export function sheetPlainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
