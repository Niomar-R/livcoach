'use client';

import type { CSSProperties } from 'react';
import { errorMessage } from '../lib/errors';
import { formatRatio } from '../lib/format';
import type { PreviewState } from '../lib/useBrandingPreview';
import { Button } from './Button';
import { TableScroll } from './TableScroll';

interface BrandingPreviewProps {
  state: PreviewState;
  onUseSuggestion: (color: string) => void;
}

export function BrandingPreview({ state, onUseSuggestion }: BrandingPreviewProps) {
  const { status, preview } = state;

  if (status === 'idle') {
    return (
      <p className="muted">
        Vul een kleur in als #RRGGBB om een voorbeeld van de huisstijl te zien.
      </p>
    );
  }
  if (status === 'error') {
    return (
      <div className="notice notice-error" role="alert">
        {errorMessage(state.error)}
      </div>
    );
  }
  if (!preview) {
    return (
      <p role="status" aria-busy="true" className="muted">
        Voorbeeld laden...
      </p>
    );
  }

  if (!preview.valid) {
    const problem = preview.problem;
    return (
      <div className="notice notice-error" role="alert">
        {problem ? (
          <>
            <p>
              Deze kleur heeft te weinig contrast met de achtergrond (
              {formatRatio(problem.contrast)} : 1, minimaal {formatRatio(problem.required)} : 1).
            </p>
            <Button
              variant="secondary"
              onClick={() => {
                onUseSuggestion(problem.suggestion);
              }}
            >
              Gebruik voorgestelde kleur ({problem.suggestion})
            </Button>
          </>
        ) : (
          <p>Deze kleur is niet geldig. Gebruik de vorm #RRGGBB.</p>
        )}
      </div>
    );
  }

  const tokens = preview.branding?.tokens ?? {};
  const report = preview.report;
  const style = {
    '--preview-primary': tokens['color.action.primary'],
    '--preview-on-primary': tokens['color.action.on-primary'],
    '--preview-hover': tokens['color.action.primary.hover'],
    '--preview-pressed': tokens['color.action.primary.pressed'],
    '--preview-disabled': tokens['color.action.primary.disabled'],
    '--preview-on-disabled': tokens['color.action.on-primary.disabled'],
    '--preview-focus': tokens['color.action.focus'],
    '--preview-brand-text': tokens['color.brand.text'],
    '--preview-subtle': tokens['color.brand.subtle'],
  } as CSSProperties;

  const rows: [string, number][] = report
    ? [
        ['Primaire kleur op achtergrond', report.primaryOnSurface],
        ['Tekst op knop', report.onPrimaryOnPrimary],
        ['Tekst op knop (hover)', report.onPrimaryOnHover],
        ['Tekst op knop (ingedrukt)', report.onPrimaryOnPressed],
        ['Merktekst op wit', report.brandTextOnSurface],
        ['Merktekst op lichte merkvlak', report.brandTextOnSubtle],
        ['Focusring op achtergrond', report.focusOnSurface],
      ]
    : [];

  return (
    <section className="preview-panel" aria-labelledby="preview-title" style={style}>
      <h3 id="preview-title">Voorbeeld huisstijl</h3>
      <div className="preview-samples">
        <button type="button" className="preview-button">
          Voorbeeldknop
        </button>
        <button type="button" className="preview-button" disabled>
          Uitgeschakeld
        </button>
        <button type="button" className="preview-button preview-focus">
          Met focusring
        </button>
        <span className="preview-text-on-white">Voorbeeldtekst op wit</span>
        <span className="preview-text-on-subtle">Voorbeeldtekst op lichte vlak</span>
      </div>

      {rows.length > 0 ? (
        <>
          <h4>Contrast</h4>
          <ul>
            {rows.map(([label, value]) => (
              <li key={label}>
                {label}: {formatRatio(value)} : 1
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <TableScroll label="Afgeleide kleurtokens">
        <table>
          <caption>Afgeleide kleurtokens</caption>
          <thead>
            <tr>
              <th scope="col">Token</th>
              <th scope="col">Kleur</th>
              <th scope="col">Voorbeeld</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(tokens).map(([name, hex]) => (
              <tr key={name}>
                <th scope="row">
                  <code>{name}</code>
                </th>
                <td>
                  <code>{hex}</code>
                </td>
                <td>
                  <span className="swatch" style={{ background: hex }} aria-hidden="true" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </section>
  );
}
