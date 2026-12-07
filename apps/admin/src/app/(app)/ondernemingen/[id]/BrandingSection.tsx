'use client';

import { useEffect, useState } from 'react';
import { BrandingPreview } from '../../../../components/BrandingPreview';
import { Button } from '../../../../components/Button';
import { ColorField } from '../../../../components/ColorField';
import { Notice } from '../../../../components/Notice';
import { client } from '../../../../lib/api';
import { contrastSuggestion, errorMessage } from '../../../../lib/errors';
import { isHexColor } from '../../../../lib/format';
import { useBrandingPreview } from '../../../../lib/useBrandingPreview';
import type { SectionProps } from './sections';

export function BrandingSection({ tenant, onChanged, onMessage }: SectionProps) {
  const [color, setColor] = useState(tenant.primaryColor ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const preview = useBrandingPreview(color);
  const invalid = preview.status === 'ready' && preview.preview?.valid === false;

  useEffect(() => {
    setColor(tenant.primaryColor ?? '');
  }, [tenant.primaryColor]);

  function change(value: string) {
    setColor(value);
    setError(null);
    setSuggestion(null);
  }

  async function save() {
    if (busy || invalid || !isHexColor(color)) return;
    setBusy(true);
    setError(null);
    setSuggestion(null);
    try {
      await client.setPrimaryColor(tenant.id, color);
      onMessage('Huisstijl opgeslagen.');
      onChanged();
    } catch (e: unknown) {
      setError(errorMessage(e));
      setSuggestion(contrastSuggestion(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="sec-branding">
      <h2 id="sec-branding">Huisstijl</h2>
      <p>
        Huidige kleur:{' '}
        {tenant.primaryColor ? <code>{tenant.primaryColor}</code> : 'geen (platformthema)'}
        {tenant.branding ? (
          <>
            {' '}
            · Brandingversie: <code>{tenant.branding.version}</code>
          </>
        ) : null}
      </p>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {error ? (
          <Notice kind="error">
            <p>{error}</p>
            {suggestion ? (
              <Button
                variant="secondary"
                onClick={() => {
                  change(suggestion);
                }}
              >
                Gebruik voorgestelde kleur ({suggestion})
              </Button>
            ) : null}
          </Notice>
        ) : null}
        <ColorField value={color} onChange={change} />
        <BrandingPreview state={preview} onUseSuggestion={change} />
        <div>
          <Button type="submit" disabled={busy || invalid || !isHexColor(color)}>
            Kleur opslaan
          </Button>
        </div>
      </form>
    </section>
  );
}
