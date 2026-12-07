'use client';

import { isHexColor } from '../lib/format';
import { Field } from './Field';

interface ColorFieldProps {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  disabled?: boolean;
}

/** Tekstveld (#RRGGBB) en kleurkiezer, gesynchroniseerd. */
export function ColorField({
  label = 'Primaire kleur',
  value,
  onChange,
  error,
  disabled,
}: ColorFieldProps) {
  return (
    <Field label={label} hint="Vorm #RRGGBB, bijvoorbeeld #1f4e8c." error={error}>
      {(control) => (
        <div className="row row-center">
          <input
            className="input"
            {...control}
            type="text"
            value={value}
            maxLength={7}
            autoComplete="off"
            spellCheck={false}
            disabled={disabled}
            onChange={(event) => {
              onChange(event.target.value.trim());
            }}
          />
          <input
            className="input"
            type="color"
            aria-label="Kleur kiezen"
            value={isHexColor(value) ? value.toLowerCase() : '#000000'}
            disabled={disabled}
            onChange={(event) => {
              onChange(event.target.value);
            }}
          />
        </div>
      )}
    </Field>
  );
}
