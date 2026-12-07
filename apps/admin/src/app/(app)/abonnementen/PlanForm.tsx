'use client';

import type { CreatePlanInput, ModuleKey, Plan, UpdatePlanInput } from '@livcoach/api-client';
import type { FormEvent } from 'react';
import { useState } from 'react';
import { Button } from '../../../components/Button';
import { Dialog } from '../../../components/Dialog';
import { Checkbox, SelectField, TextField } from '../../../components/Field';
import { Notice } from '../../../components/Notice';
import { client } from '../../../lib/api';
import { errorDetails, errorMessage, isApiError } from '../../../lib/errors';
import {
  centsToEuroInput,
  MODULE_KEYS,
  MODULE_LABELS,
  parseEuroToCents,
  PERIOD_LABELS,
} from '../../../lib/format';

type Period = 'monthly' | 'yearly';

interface PlanFormProps {
  plan?: Plan;
  submitLabel: string;
  onSaved: (plan: Plan) => void;
  onCancel?: () => void;
}

export function PlanForm({ plan, submitLabel, onSaved, onCancel }: PlanFormProps) {
  const [name, setName] = useState(plan?.name ?? '');
  const [modules, setModules] = useState<ModuleKey[]>(plan?.includedModules ?? []);
  const [price, setPrice] = useState(centsToEuroInput(plan?.priceCents ?? null));
  const [period, setPeriod] = useState<Period | ''>(plan?.billingPeriod ?? '');
  const [isActive, setIsActive] = useState(plan?.isActive ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<string[]>([]);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  function toggle(key: ModuleKey, checked: boolean) {
    setModules((prev) => (checked ? [...prev, key] : prev.filter((k) => k !== key)));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setDetails([]);
    setNameError(null);
    setPriceError(null);

    const trimmed = price.trim();
    let priceCents: number | null = null;
    if (trimmed) {
      priceCents = parseEuroToCents(trimmed);
      if (priceCents === null) {
        setPriceError("Voer een bedrag in euro's in, bijvoorbeeld 29,50.");
        return;
      }
      if (!period) {
        setPriceError('Kies een periode bij een prijs.');
        return;
      }
    }

    setBusy(true);
    try {
      const included = MODULE_KEYS.filter((key) => modules.includes(key));
      let saved: Plan;
      if (plan) {
        const input: UpdatePlanInput = {
          name: name.trim(),
          includedModules: included,
          isActive,
          priceCents,
          billingPeriod: priceCents === null ? null : period || null,
        };
        saved = await client.updatePlan(plan.id, input);
      } else {
        const input: CreatePlanInput = {
          name: name.trim(),
          includedModules: included,
          isActive,
          ...(priceCents !== null && period ? { priceCents, billingPeriod: period } : {}),
        };
        saved = await client.createPlan(input);
        setName('');
        setModules([]);
        setPrice('');
        setPeriod('');
        setIsActive(true);
      }
      onSaved(saved);
    } catch (e: unknown) {
      const message = errorMessage(e);
      if (isApiError(e, 409)) setNameError(message);
      else setError(message);
      setDetails(errorDetails(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={(event) => void submit(event)}>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {details.length > 0 ? (
        <Notice kind="error">
          <ul>
            {details.map((detail) => (
              <li key={detail}>{detail}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      <TextField
        label="Naam"
        required
        error={nameError}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <fieldset>
        <legend>Inbegrepen modules</legend>
        <div className="check-grid">
          {MODULE_KEYS.map((key) => (
            <Checkbox
              key={key}
              label={MODULE_LABELS[key]}
              checked={modules.includes(key)}
              onChange={(event) => {
                toggle(key, event.target.checked);
              }}
            />
          ))}
        </div>
      </fieldset>
      <div className="form-grid">
        <TextField
          label="Prijs in euro's (optioneel)"
          inputMode="decimal"
          error={priceError}
          hint="Bijvoorbeeld 29,50. Laat leeg als de prijs nog niet is vastgesteld."
          value={price}
          onChange={(event) => {
            setPrice(event.target.value);
          }}
        />
        <SelectField
          label="Periode"
          value={period}
          onChange={(event) => {
            setPeriod(event.target.value as Period | '');
          }}
        >
          <option value="">Geen</option>
          {(Object.keys(PERIOD_LABELS) as Period[]).map((key) => (
            <option key={key} value={key}>
              {PERIOD_LABELS[key]}
            </option>
          ))}
        </SelectField>
      </div>
      <Checkbox
        label="Actief"
        checked={isActive}
        onChange={(event) => {
          setIsActive(event.target.checked);
        }}
      />
      <div className="dialog-actions" style={{ justifyContent: 'flex-start' }}>
        <Button type="submit" disabled={busy}>
          {submitLabel}
        </Button>
        {onCancel ? (
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            Annuleren
          </Button>
        ) : null}
      </div>
    </form>
  );
}

export function PlanDialog({
  plan,
  onClose,
  onSaved,
}: {
  plan: Plan | null;
  onClose: () => void;
  onSaved: (plan: Plan) => void;
}) {
  return (
    <Dialog open={plan !== null} title="Plan bewerken" onClose={onClose}>
      {plan ? (
        <PlanForm
          key={plan.id}
          plan={plan}
          submitLabel="Plan opslaan"
          onSaved={onSaved}
          onCancel={onClose}
        />
      ) : null}
    </Dialog>
  );
}
