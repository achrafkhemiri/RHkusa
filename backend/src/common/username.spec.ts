import {
  firstAvailableUsername,
  normalizeUsername,
  sanitizeUsernamePart,
  USERNAME_MAX_LENGTH,
  USERNAME_PATTERN,
  usernameBase,
  usernameBaseFromEmail,
  usernameCandidate,
} from './username';

describe('username rules', () => {
  it('removes accents, spaces and special characters', () => {
    expect(sanitizeUsernamePart('  Éloïse-Marie ')).toBe('eloisemarie');
    expect(sanitizeUsernamePart("Ben M'Rad")).toBe('benmrad');
    expect(sanitizeUsernamePart(null)).toBe('');
  });

  it('builds « nom.prenom » like kusa-erp', () => {
    expect(usernameBase('Ben Salah', 'Mohamed Amine')).toBe(
      'bensalah.mohamedamine',
    );
    expect(usernameBase('Dupré', 'Éloïse')).toBe('dupre.eloise');
    expect(usernameBase('', 'Ali')).toBe('ali');
    expect(usernameBase('***', '###')).toBe('');
  });

  it('derives a base from an email address', () => {
    expect(usernameBaseFromEmail('John.Doe@example.com')).toBe('john.doe');
    expect(usernameBaseFromEmail('---@example.com')).toBe('utilisateur');
  });

  it('adds a numeric suffix and keeps the maximum length', () => {
    expect(usernameCandidate('ben.ali', 1)).toBe('ben.ali');
    expect(usernameCandidate('ben.ali', 2)).toBe('ben.ali.2');
    const long = 'a'.repeat(60);
    expect(usernameCandidate(long, 1)).toHaveLength(USERNAME_MAX_LENGTH);
    expect(usernameCandidate(long, 12)).toHaveLength(USERNAME_MAX_LENGTH);
    expect(usernameCandidate(long, 12).endsWith('.12')).toBe(true);
  });

  it('returns the first free candidate', async () => {
    const taken = new Set(['ben.ali', 'ben.ali.2']);
    await expect(
      firstAvailableUsername('ben.ali', (candidate) =>
        Promise.resolve(taken.has(candidate)),
      ),
    ).resolves.toBe('ben.ali.3');
  });

  it('generated usernames always satisfy the validation pattern', () => {
    for (const [lastName, firstName] of [
      ['Ben Salah', 'Mohamed'],
      ['Dupré', 'Éloïse'],
      ['Trabelsi', 'Sana-Lina'],
    ]) {
      expect(
        USERNAME_PATTERN.test(
          usernameCandidate(usernameBase(lastName, firstName), 3),
        ),
      ).toBe(true);
    }
    expect(USERNAME_PATTERN.test('Ben.Ali')).toBe(false);
    expect(normalizeUsername('  Ben.Ali ')).toBe('ben.ali');
  });
});
