'use client';

import type { CreateTenantInput, TenantCreated } from '@livcoach/api-client';
import Link from 'next/link';
import type { FormEvent } from 'react';
import { useRef, useState } from 'react';
import { BrandingPreview } from '../../../../components/BrandingPreview';
import { Button } from '../../../../components/Button';
import { ColorField } from '../../../../components/ColorField';
import { DataState } from '../../../../components/DataState';
import { SelectField, TextField } from '../../../../components/Field';
import { Notice } from '../../../../components/Notice';
import { client } from '../../../../lib/api';
import { errorDetails, errorMessage, isApiError } from '../../../../lib/errors';
import { isHexColor } from '../../../../lib/format';
import { useAsync } from '../../../../lib/useAsync';
import { useBrandingPreview } from '../../../../lib/useBrandingPreview';
import { usePageTitle } from '../../../../lib/usePageTitle';

const TENANT_DOMAIN = process.env.NEXT_PUBLIC_TENANT_DOMAIN ?? '';

interface Values {
  name: string;
  slug: string;
  loginCode: string;
  primaryColor: string;
  planId: string;
  ownerEmail: string;
}

const EMPTY: Values = {
  name: '',
  slug: '',
  loginCode: '',
  primaryColor: '#1f4e8c',
  planId: '',
  ownerEmail: '',
};

type FieldErrors = Partial<Record<keyof Values, string>>;

export default function NewTenantPage() {
  usePageTitle('Onderneming aanmaken');
  const plans = useAsync(() => client.listPlans({ limit: 100 }), []);
  const [values, setValues] = useState<Values>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [details, setDetails] = useState<string[]>([]);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [created, setCreated] = useState<TenantCreated | null>(null);
  // Eén sleutel per formulierstaat: dezelfde invoer opnieuw versturen is veilig herhaalbaar.
  const idempotencyKey = useRef<string | null>(null);
  const preview = useBrandingPreview(values.primaryColor);

  const activePlans = (plans.data?.items ?? []).filter((plan) => plan.isActive);
  const colorInvalid = preview.status === 'ready' && preview.preview?.valid === false;

  function update<K extends keyof Values>(key: K, value: Values[K]) {
    idempotencyKey.current = null;
    setValues((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || colorInvalid) return;
    setBusy(true);
    setFormError(null);
    setDetails([]);
    setFieldErrors({});
    idempotencyKey.current ??= crypto.randomUUID();
    const input: CreateTenantInput = {
      name: values.name.trim(),
      slug: values.slug.trim(),
      primaryColor: values.primaryColor,
      planId: values.planId,
      ownerEmail: values.ownerEmail.trim(),
      ...(values.loginCode.trim() ? { loginCode: values.loginCode.trim() } : {}),
    };
    try {
      const result = await client.createTenant(input, idempotencyKey.current);
      idempotencyKey.current = null;
      setCreated(result);
    } catch (error: unknown) {
      const message = errorMessage(error);
      if (isApiError(error)) {
        if (error.code === 'slug_taken') setFieldErrors({ slug: message });
        else if (error.code === 'login_code_taken') setFieldErrors({ loginCode: message });
        else setFormError(message);
        setDetails(errorDetails(error));
      } else {
        setFormError(message);
      }
      // Een definitief antwoord van de server hoort bij deze sleutel; bij een netwerkfout blijft hij.
      if (isApiError(error) && error.status !== 0) idempotencyKey.current = null;
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return (
      <>
        <h1>Onderneming aanmaken</h1>
        <Notice kind="success">
          Onderneming aangemaakt. Er is een uitnodiging verstuurd naar {values.ownerEmail.trim()}.
        </Notice>
        <p>
          <Link className="button" href={`/ondernemingen/${created.tenant.id}`}>
            Naar de onderneming
          </Link>
        </p>
      </>
    );
  }

  const slugHint = (
    <>
      Eén DNS-label: kleine letters, cijfers en koppeltekens.
      {TENANT_DOMAIN && values.slug ? ` Adres: ${values.slug}.${TENANT_DOMAIN}` : ''}
    </>
  );

  return (
    <>
      <h1>Onderneming aanmaken</h1>
      <DataState status={plans.status} error={plans.error} onRetry={plans.reload}>
        <form className="card stack" onSubmit={(event) => void submit(event)}>
          {formError ? <Notice kind="error">{formError}</Notice> : null}
          {details.length > 0 ? (
            <Notice kind="error">
              <ul>
                {details.map((detail) => (
                  <li key={detail}>{detail}</li>
                ))}
              </ul>
            </Notice>
          ) : null}
          <div className="form-grid">
            <TextField
              label="Naam"
              required
              value={values.name}
              onChange={(event) => {
                update('name', event.target.value);
              }}
            />
            <TextField
              label="Slug"
              required
              hint={slugHint}
              error={fieldErrors.slug}
              autoCapitalize="none"
              spellCheck={false}
              value={values.slug}
              onChange={(event) => {
                update('slug', event.target.value);
              }}
            />
            <TextField
              label="Ondernemingscode (optioneel)"
              error={fieldErrors.loginCode}
              autoCapitalize="none"
              spellCheck={false}
              value={values.loginCode}
              onChange={(event) => {
                update('loginCode', event.target.value);
              }}
            />
            <SelectField
              label="Abonnementsplan"
              required
              value={values.planId}
              onChange={(event) => {
                update('planId', event.target.value);
              }}
            >
              <option value="">Kies een plan</option>
              {activePlans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.name}
                </option>
              ))}
            </SelectField>
            <TextField
              label="E-mailadres eerste eigenaar"
              type="email"
              required
              autoComplete="off"
              value={values.ownerEmail}
              onChange={(event) => {
                update('ownerEmail', event.target.value);
              }}
            />
          </div>
          <ColorField
            value={values.primaryColor}
            onChange={(color) => {
              update('primaryColor', color);
            }}
          />
          <BrandingPreview
            state={preview}
            onUseSuggestion={(color) => {
              update('primaryColor', color);
            }}
          />
          <div>
            <Button
              type="submit"
              disabled={busy || colorInvalid || !isHexColor(values.primaryColor)}
            >
              Onderneming aanmaken
            </Button>
          </div>
        </form>
      </DataState>
    </>
  );
}
