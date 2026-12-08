/**
 * Leesbare samenvatting van een klantexport (`samenvatting.html`, P2.5). Statisch document zonder script: elke
 * waarde uit de database wordt ge-escaped en een Content-Security-Policy in het document verbiedt scripts, externe
 * bronnen en formulieren (SECURITY_PRIVACY.md §14).
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#39;')
    .replace(/`/gu, '&#96;');
}

const LABELS: Record<string, string> = {
  client: 'Klantgegevens',
  profile: 'Profiel',
  goals: 'Doelen',
  preferences: 'Voorkeuren',
  notes: 'Notities van de coach',
  intakes: 'Intakes',
  documents: 'Documenten',
  consents: 'Toestemmingen',
  statusHistory: 'Statusgeschiedenis',
  packages: 'Pakketten',
  appointments: 'Afspraken',
};

function renderValue(value: unknown, depth = 0): string {
  if (value === null || value === undefined) return '<span class="leeg">&ndash;</span>';
  if (typeof value === 'string') {
    return escapeHtml(value).replace(/\r?\n/gu, '<br>');
  }
  if (typeof value === 'number' || typeof value === 'boolean') return escapeHtml(String(value));
  if (Array.isArray(value)) {
    if (value.length === 0) return '<span class="leeg">&ndash;</span>';
    if (depth > 4) return '&hellip;';
    return `<ul>${value.map((v) => `<li>${renderValue(v, depth + 1)}</li>`).join('')}</ul>`;
  }
  if (typeof value === 'object') {
    if (depth > 4) return '&hellip;';
    const rows = Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${renderValue(v, depth + 1)}</dd>`)
      .join('');
    return `<dl>${rows}</dl>`;
  }
  return escapeHtml(String(value));
}

export interface SummaryInput {
  exportedAt: string;
  sections: Record<string, unknown>;
  /** Documenten met hun pad in de ZIP; `null` als het bestand niet kon worden opgenomen. */
  documentPaths: { title: string; path: string | null }[];
}

export function buildSummaryHtml(input: SummaryInput): string {
  const sections = Object.entries(input.sections)
    .map(
      ([key, value]) =>
        `<section><h2>${escapeHtml(LABELS[key] ?? key)}</h2>${renderValue(value)}</section>`,
    )
    .join('\n');
  const docs = input.documentPaths
    .map(
      (d) =>
        `<li>${escapeHtml(d.title)}: ${d.path ? escapeHtml(d.path) : 'niet opgenomen (bestand niet beschikbaar)'}</li>`,
    )
    .join('');
  return `<!doctype html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>Samenvatting van uw gegevens</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#1a1a1a}
h1{font-size:1.6rem}h2{font-size:1.2rem;margin-top:2rem;border-bottom:1px solid #ccc;padding-bottom:.25rem}
dl{display:grid;grid-template-columns:minmax(8rem,14rem) 1fr;gap:.25rem 1rem;margin:.5rem 0}
dt{font-weight:600;color:#444}dd{margin:0}ul{margin:.25rem 0;padding-left:1.2rem}.leeg{color:#888}
</style>
</head>
<body>
<h1>Samenvatting van uw gegevens</h1>
<p>Samengesteld op ${escapeHtml(input.exportedAt)}. De volledige, machineleesbare gegevens staan in <code>data.json</code>; uw documenten staan in de map <code>documenten</code>.</p>
${sections}
<section><h2>Bestanden in deze export</h2>${docs ? `<ul>${docs}</ul>` : '<span class="leeg">Geen documenten.</span>'}</section>
</body>
</html>
`;
}
