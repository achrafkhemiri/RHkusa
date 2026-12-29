import { normalizeName } from '../duplicates';

/** Champs de saisie d'un formulaire (natifs, ou composants liés par formControlName). */
const NATIVE_FIELD_SELECTOR =
  'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]), select, textarea';
const FIELD_SELECTOR = `${NATIVE_FIELD_SELECTOR}, [formcontrolname]`;

/** Champ en erreur : contrôle Angular invalide, ou marqué invalide par la page. */
const INVALID_SELECTOR = '.ng-invalid, [aria-invalid="true"], .is-invalid';

/** Message d'erreur affiché par une page (bandeau), hors avertissements. */
const ALERT_SELECTOR = '[role="alert"]:not(.warning):not(.notice-warning)';

/** Éléments de l'application qui ne sont pas des formulaires (notifications, erreur). */
export const APP_NOTICE_SELECTOR = '.toast-stack, .form-error-dialog';

/** Classe de surbrillance du champ à corriger (styles globaux). */
export const FIELD_ERROR_FOCUS_CLASS = 'field-error-focus';
export const FIELD_ERROR_FOCUS_MS = 2_000;

export function isVisible(element: Element): boolean {
  return (
    element instanceof HTMLElement &&
    element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility !== 'hidden'
  );
}

/** Champs de saisie visibles du formulaire. */
export function visibleFields(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FIELD_SELECTOR)).filter(isVisible);
}

/** Champs en erreur visibles, dans l'ordre du formulaire (un champ par contrôle). */
export function invalidFields(root: ParentNode): HTMLElement[] {
  const fields = Array.from(root.querySelectorAll<HTMLElement>(FIELD_SELECTOR)).filter(
    (field) => field.matches(INVALID_SELECTOR) && !field.matches(':disabled') && isVisible(field),
  );
  // Un composant (formControlName) et le champ natif qu'il contient : garder le premier.
  return fields.filter(
    (field) => !fields.some((other) => other !== field && other.contains(field)),
  );
}

const clean = (text: string | null | undefined): string =>
  (text ?? '')
    .replace(/\(facultati(f|ve)\)/gi, '')
    .replace(/[*:]+\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Conteneur du champ (libellé, message d'erreur), selon les mises en page du projet. */
function fieldContainer(field: HTMLElement): HTMLElement | null {
  return (
    field.closest<HTMLElement>('.field, .form-field, .field-group, .form-row, label') ??
    field.parentElement
  );
}

/** Libellé lisible du champ. */
export function fieldLabel(field: HTMLElement): string {
  const doc = field.ownerDocument;
  if (field.id) {
    const label = doc.querySelector(`label[for="${CSS.escape(field.id)}"]`);
    if (label) return clean(firstText(label));
  }
  const labelledBy = field.getAttribute('aria-labelledby');
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => doc.getElementById(id)?.textContent ?? '')
      .join(' ');
    if (clean(text)) return clean(text);
  }
  if (field.getAttribute('aria-label')) return clean(field.getAttribute('aria-label'));
  const container = fieldContainer(field);
  const caption = container?.querySelector('label, .field-label, legend, span');
  if (caption && !caption.contains(field)) return clean(firstText(caption));
  if (container?.tagName === 'LABEL') return clean(firstText(container));
  return (
    clean(field.getAttribute('placeholder')) || clean(field.getAttribute('name')) || 'ce champ'
  );
}

/** Texte propre d'un libellé, sans celui des champs ou messages qu'il contient. */
function firstText(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  copy
    .querySelectorAll('input, select, textarea, small, .field-error, .hint')
    .forEach((node) => node.remove());
  return copy.textContent ?? '';
}

/** Message d'erreur affiché sous le champ, s'il y en a un. */
export function fieldMessage(field: HTMLElement): string {
  const container = fieldContainer(field);
  const error = container?.querySelector('.field-error, .error, .error-text');
  return clean(error?.textContent);
}

/** Bandeau d'erreur visible de la page ou de la fenêtre. */
export function visibleAlert(root: Element): string {
  const scopes = [root, root.closest('dialog'), root.ownerDocument.querySelector('main')].filter(
    (scope): scope is Element => !!scope,
  );
  for (const scope of scopes) {
    const alert = Array.from(scope.querySelectorAll(ALERT_SELECTOR)).find(
      (element) =>
        isVisible(element) && !element.closest(APP_NOTICE_SELECTOR) && clean(element.textContent),
    );
    if (alert) return clean(alert.textContent);
  }
  return '';
}

/** Mots du serveur (souvent en anglais) rapprochés des libellés des formulaires. */
const SYNONYMS: Record<string, string> = {
  email: 'mail',
  username: 'utilisateur',
  phone: 'telephone',
  name: 'nom',
  title: 'titre',
  reference: 'reference',
  start: 'debut',
  end: 'fin',
  amount: 'montant',
  password: 'passe',
  account: 'compte',
  category: 'categorie',
  department: 'departement',
  team: 'equipe',
  branch: 'branche',
  company: 'entreprise',
};
const STOP_WORDS = new Set([
  'les',
  'des',
  'une',
  'pour',
  'avec',
  'dans',
  'sur',
  'par',
  'the',
  'and',
  'this',
  'with',
]);

function words(text: string): string[] {
  return normalizeName(text.replace(/e-mail/gi, 'mail'))
    .split(/[^a-z0-9]+/)
    .map((word) => SYNONYMS[word] ?? word)
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word));
}

/**
 * Champ dont le libellé apparaît dans le message du serveur (ex. « Ce code est déjà
 * utilisé » → champ « Code »), ou null.
 */
export function guessField(root: ParentNode, message: string): HTMLElement | null {
  const said = new Set(words(message));
  if (!said.size) return null;
  let best: { field: HTMLElement; score: number } | null = null;
  for (const field of Array.from(root.querySelectorAll<HTMLElement>(FIELD_SELECTOR))) {
    if (!isVisible(field) || field.matches(':disabled')) continue;
    const score = words(fieldLabel(field)).filter((word) => said.has(word)).length;
    if (score > 0 && (!best || score > best.score)) best = { field, score };
  }
  return best?.field ?? null;
}

/** Amène l'utilisateur sur le champ : défilement, curseur dedans, surbrillance. */
export function revealField(field: HTMLElement): void {
  field.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const focusable = field.matches(NATIVE_FIELD_SELECTOR)
    ? field
    : (field.querySelector<HTMLElement>('input, select, textarea, button, [tabindex]') ?? field);
  focusable.focus({ preventScroll: true });
  field.classList.remove(FIELD_ERROR_FOCUS_CLASS);
  void field.offsetWidth; // relance l'animation
  field.classList.add(FIELD_ERROR_FOCUS_CLASS);
  setTimeout(() => field.classList.remove(FIELD_ERROR_FOCUS_CLASS), FIELD_ERROR_FOCUS_MS);
}
