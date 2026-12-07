'use client';

import { useRef, useState } from 'react';
import { Button } from '../../../../components/Button';
import { ConfirmDialog } from '../../../../components/Dialog';
import { Notice } from '../../../../components/Notice';
import { client } from '../../../../lib/api';
import { errorMessage } from '../../../../lib/errors';
import type { SectionProps } from './sections';

const TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
type LogoType = (typeof TYPES)[number];
const MAX_BYTES = 512 * 1024;
const POLL_MS = 1000;
const POLL_TIMEOUT_MS = 60_000;

const REJECTED_TEXT: Record<string, string> = {
  infected: 'Het bestand bevat schadelijke inhoud en is geweigerd.',
  type_mismatch: 'De inhoud komt niet overeen met een PNG-, JPEG- of WebP-afbeelding.',
  size_mismatch: 'De grootte van het bestand komt niet overeen met de opgave.',
  dimensions_invalid:
    'De afmetingen zijn niet toegestaan: de langste zijde moet 256 tot 4096 pixels zijn en de kortste minstens 16.',
  object_missing: 'Het bestand is niet ontvangen. Probeer het opnieuw.',
};

function isLogoType(value: string): value is LogoType {
  return (TYPES as readonly string[]).includes(value);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function LogoSection({ tenant, onChanged, onMessage }: SectionProps) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  async function upload(file: File) {
    setError(null);
    if (!isLogoType(file.type)) {
      setError('Kies een PNG-, JPEG- of WebP-afbeelding. SVG wordt niet ondersteund.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setError('Het bestand is te groot: maximaal 512 KiB.');
      return;
    }
    setBusy(true);
    try {
      setStep('Uploaden…');
      const { fileId, upload: target } = await client.registerLogoUpload(tenant.id, {
        filename: file.name,
        contentType: file.type,
        sizeBytes: file.size,
      });
      await client.putToTarget(target, file);
      let status = await client.completeLogoUpload(tenant.id, fileId);
      setStep('Bestand wordt gecontroleerd…');
      const deadline = Date.now() + POLL_TIMEOUT_MS;
      while (status.status === 'scanning' || status.status === 'pending_upload') {
        if (Date.now() > deadline) {
          throw new Error('De controle duurt langer dan verwacht. Probeer het later opnieuw.');
        }
        await sleep(POLL_MS);
        status = await client.getLogoUploadStatus(tenant.id, fileId);
      }
      if (status.status !== 'available') {
        setError(
          REJECTED_TEXT[status.scanResult ?? ''] ?? 'Het bestand is geweigerd door de controle.',
        );
        return;
      }
      await client.setLogo(tenant.id, fileId);
      onMessage('Logo opgeslagen.');
      onChanged();
    } catch (e: unknown) {
      setError(e instanceof Error && !('status' in e) ? e.message : errorMessage(e));
    } finally {
      setBusy(false);
      setStep(null);
      if (input.current) input.current.value = '';
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await client.removeLogo(tenant.id);
      setConfirmRemove(false);
      onMessage('Logo verwijderd.');
      onChanged();
    } catch (e: unknown) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="sec-logo">
      <h2 id="sec-logo">Logo</h2>
      <p>PNG, JPEG of WebP, maximaal 512 KiB; langste zijde 256 tot 4096 pixels. Geen SVG.</p>
      {tenant.logoUrl ? (
        <img
          src={tenant.logoUrl}
          alt={`Logo van ${tenant.name}`}
          style={{ maxWidth: 240, maxHeight: 120, objectFit: 'contain' }}
        />
      ) : (
        <p>Geen logo ingesteld.</p>
      )}
      {error ? (
        <Notice kind="error">
          <p>{error}</p>
        </Notice>
      ) : null}
      {step ? <p role="status">{step}</p> : null}
      <div className="stack">
        <label>
          {tenant.logoUrl ? 'Logo vervangen' : 'Logo uploaden'}
          <input
            ref={input}
            type="file"
            accept={TYPES.join(',')}
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
            }}
          />
        </label>
        {tenant.logoUrl ? (
          <div>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => {
                setConfirmRemove(true);
              }}
            >
              Logo verwijderen
            </Button>
          </div>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirmRemove}
        title="Logo verwijderen"
        danger
        busy={busy}
        error={error}
        onConfirm={() => void remove()}
        onCancel={() => {
          setConfirmRemove(false);
        }}
      >
        <p>Het logo van {tenant.name} wordt verwijderd; er geldt weer het platformthema.</p>
      </ConfirmDialog>
    </section>
  );
}
