import {
  hasRichContent,
  highlightRichText,
  plainTextToHtml,
  printableSheetHtml,
  richTextPlain,
  sanitizeRichText,
} from './rich-text';

describe('sanitizeRichText', () => {
  it('garde titres, listes, tableaux et styles autorisés', () => {
    const html =
      '<h2 style="text-align: center; color: rgb(29, 78, 216)">Missions</h2>' +
      '<ol><li><b>Accueil</b></li></ol>' +
      '<table><tbody><tr><td colspan="2" style="background-color: rgb(254, 240, 138)">A</td></tr></tbody></table>';
    const clean = sanitizeRichText(html);
    expect(clean).toContain(
      '<h2 style="color: rgb(29, 78, 216); text-align: center">Missions</h2>',
    );
    expect(clean).toContain('<ol><li><b>Accueil</b></li></ol>');
    expect(clean).toContain('<td style="background-color: rgb(254, 240, 138)" colspan="2">A</td>');
  });

  it('retire scripts, événements, liens javascript:, images et cadres', () => {
    const clean = sanitizeRichText(
      '<p onclick="alert(1)">Texte<script>alert(2)</script></p><a href="javascript:alert(3)">lien</a>' +
        '<img src="x" onerror="alert(4)"><iframe src="https://exemple.test"></iframe>',
    );
    expect(clean).toBe('<p>Texte</p><a>lien</a>');
  });

  it('nettoie un collage Word et transforme ses paragraphes de liste en vraies listes', () => {
    const word =
      '<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal{margin:0}</style></head><body>' +
      '<!--StartFragment--><p class="MsoNormal" style="mso-line-height-alt:12pt;font-family:Calibri">Règles<o:p></o:p></p>' +
      '<p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">·<span>&nbsp;&nbsp;</span></span>Ponctualité</p>' +
      '<p class="MsoListParagraph" style="mso-list:l0 level2 lfo1"><span style="mso-list:Ignore">o<span>&nbsp;</span></span>Badge</p>' +
      '<p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">·<span>&nbsp;</span></span>Tenue</p>' +
      '<p class="MsoListParagraph" style="mso-list:l1 level1 lfo2"><span style="mso-list:Ignore">1.<span>&nbsp;</span></span>Étape</p>' +
      '<!--EndFragment--></body></html>';
    const clean = sanitizeRichText(word);
    expect(clean).toContain('<p style="font-family: Calibri">Règles</p>');
    expect(clean).toContain(
      '<ul><li>Ponctualité<ul><li>Badge</li></ul></li><li>Tenue</li><li>Étape</li></ul>',
    );
    expect(clean).not.toMatch(/mso|Mso|o:p|StartFragment|<style/);
  });

  it('commence une liste numérotée quand la marque est un numéro', () => {
    const clean = sanitizeRichText(
      '<p style="mso-list:l1 level1 lfo2"><span style="mso-list:Ignore">1.</span>Un</p>' +
        '<p style="mso-list:l1 level1 lfo2"><span style="mso-list:Ignore">2.</span>Deux</p>',
    );
    expect(clean).toBe('<ol><li>Un</li><li>Deux</li></ol>');
  });

  it('retire les couleurs « automatiques » collées (noir, transparent)', () => {
    expect(
      sanitizeRichText('<span style="color: windowtext; background-color: transparent">a</span>'),
    ).toBe('<span>a</span>');
  });
});

describe('outils de contenu riche', () => {
  it('convertit un texte collé en paragraphes', () => {
    expect(plainTextToHtml('Ligne 1\nLigne 2\n\n<b>Fin</b>')).toBe(
      '<p>Ligne 1<br>Ligne 2</p><p>&lt;b&gt;Fin&lt;/b&gt;</p>',
    );
  });

  it('reconnaît un contenu vide', () => {
    expect(hasRichContent('<p> <br></p>')).toBeFalse();
    expect(hasRichContent('<table><tr><td></td></tr></table>')).toBeTrue();
    expect(richTextPlain('<h1>Titre</h1><p>Texte</p>')).toBe('TitreTexte');
  });

  it('surligne la recherche sans tenir compte des accents ni de la casse', () => {
    const { html, count } = highlightRichText('<p>Procédure et <b>procedure</b></p>', 'PROCEDURE');
    expect(count).toBe(2);
    expect(html).toBe(
      '<p><mark class="search-hit">Procédure</mark> et <b><mark class="search-hit">procedure</mark></b></p>',
    );
  });

  it('prépare une page imprimable échappée et nettoyée', () => {
    const page = printableSheetHtml({
      code: 'FCH-001',
      title: 'Poste <Comptable>',
      summary: null,
      category: { name: 'Fiche de poste' },
      version: 2,
      updatedAt: '2026-12-01T10:00:00.000Z',
      contentHtml: '<p>Texte</p><script>x()</script>',
    });
    expect(page).toContain('<h1>Poste &lt;Comptable&gt;</h1>');
    expect(page).toContain('Version 2');
    expect(page).toContain('<main><p>Texte</p></main>');
    expect(page).not.toContain('<script>');
  });
});
