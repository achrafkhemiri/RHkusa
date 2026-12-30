import { sanitizeSheetHtml, sheetPlainText } from './rich-text';

describe('sanitizeSheetHtml', () => {
  it('garde la mise en forme : titres, listes, tableaux, styles autorisés', () => {
    const html =
      '<h2 style="text-align: center; color: #1d4ed8">Missions</h2>' +
      '<ul><li><strong>Accueil</strong> et <u>orientation</u></li></ul>' +
      '<table><tbody><tr><td colspan="2" style="background-color: yellow">A</td></tr></tbody></table>';
    expect(sanitizeSheetHtml(html)).toBe(
      '<h2 style="text-align: center; color: #1d4ed8">Missions</h2>' +
        '<ul><li><strong>Accueil</strong> et <u>orientation</u></li></ul>' +
        '<table><tbody><tr><td colspan="2" style="background-color: yellow">A</td></tr></tbody></table>',
    );
  });

  it('retire scripts, gestionnaires d’événements, liens javascript: et images', () => {
    const html =
      '<p onclick="alert(1)">Texte<script>alert(2)</script></p>' +
      '<a href="javascript:alert(3)">lien</a><img src="x" onerror="alert(4)">' +
      '<iframe src="https://exemple.test"></iframe>';
    const clean = sanitizeSheetHtml(html);
    expect(clean).toBe('<p>Texte</p><a>lien</a>');
    expect(clean).not.toMatch(/alert|script|onerror|iframe/);
  });

  it('nettoie un collage Word : commentaires, styles mso, balises Office', () => {
    const html =
      '<!--[if gte mso 9]><xml><o:OfficeDocumentSettings/></xml><![endif]-->' +
      '<p class="MsoNormal" style="mso-line-height-alt: 12pt; font-family: Calibri; font-size: 11pt">' +
      'Règle<o:p></o:p></p><style>p.MsoNormal{margin:0}</style>';
    expect(sanitizeSheetHtml(html)).toBe(
      '<p style="font-family: Calibri; font-size: 11pt">Règle</p>',
    );
  });

  it('refuse les styles dangereux et garde les liens http(s)', () => {
    expect(
      sanitizeSheetHtml(
        '<span style="background-image: url(x); color: expression(1)">a</span>' +
          '<a href="https://rh.test/proc" target="_self">b</a>',
      ),
    ).toBe(
      '<span>a</span><a href="https://rh.test/proc" rel="noopener noreferrer" target="_blank">b</a>',
    );
  });

  it('donne le texte brut pour la recherche', () => {
    expect(sheetPlainText('<h1>Titre</h1><p>Un&nbsp;texte</p>')).toBe(
      'Titre Un texte',
    );
  });
});
