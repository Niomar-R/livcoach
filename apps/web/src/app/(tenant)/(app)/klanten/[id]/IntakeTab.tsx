'use client';

import { useState } from 'react';
import type { AnswerValue, IntakeDetail, IntakeQuestion } from '@livcoach/api-client';
import { Button } from '../../../../../components/Button';
import { DataState } from '../../../../../components/DataState';
import { ErrorNotice } from '../../../../../components/ErrorNotice';
import { Field, SelectField } from '../../../../../components/Field';
import { Badge } from '../../../../../components/StatusBadge';
import { client } from '../../../../../lib/api';
import { INTAKE_STATUS_LABELS, formatDateTime, label } from '../../../../../lib/format';
import { useCan } from '../../../../../lib/session';
import { useAction } from '../../../../../lib/useAction';
import { useAsync } from '../../../../../lib/useAsync';

export function IntakeTab({ clientId }: { clientId: string }) {
  const canWrite = useCan('crm.intakes.write');
  const list = useAsync(() => client.listIntakes(clientId), [clientId]);
  const forms = useAsync(async () => {
    const summaries = await client.listIntakeForms();
    const full = await Promise.all(
      summaries.filter((f) => !f.archivedAt).map((f) => client.getIntakeForm(f.id)),
    );
    return full.flatMap((f) =>
      f.versions
        .filter((v) => v.status === 'published')
        .map((v) => ({ id: v.id, name: `${f.name} (versie ${v.versionNo.toString()})` })),
    );
  }, []);
  const [version, setVersion] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const action = useAction();

  async function start() {
    if (await action.run(() => client.startIntake(clientId, version))) {
      setVersion('');
      list.reload();
    }
  }

  if (openId) {
    return (
      <IntakeEditor
        clientId={clientId}
        intakeId={openId}
        canWrite={canWrite}
        onClose={() => {
          setOpenId(null);
          list.reload();
        }}
      />
    );
  }
  return (
    <div className="stack">
      <ErrorNotice error={action.error} />
      {canWrite ? (
        <div className="card row">
          <SelectField
            label="Intake starten met formulier"
            value={version}
            onChange={(e) => {
              setVersion(e.target.value);
            }}
            hint={
              forms.data?.length === 0 ? 'Er is nog geen gepubliceerd intakeformulier.' : undefined
            }
          >
            <option value="">Kies een formulier</option>
            {forms.data?.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </SelectField>
          <Button disabled={!version || action.busy} onClick={() => void start()}>
            Intake starten
          </Button>
        </div>
      ) : null}
      <DataState
        status={list.status}
        error={list.error}
        onRetry={list.reload}
        empty={list.data?.length === 0}
        emptyText="Nog geen intakes."
      >
        <ul className="list-plain">
          {list.data?.map((i) => (
            <li key={i.id} className="list-item">
              <span>
                Intake van {formatDateTime(i.createdAt)}{' '}
                <Badge>{label(INTAKE_STATUS_LABELS, i.status)}</Badge>
                {i.submittedAt ? (
                  <span className="muted"> ingediend {formatDateTime(i.submittedAt)}</span>
                ) : null}
              </span>
              <Button
                small
                variant="secondary"
                onClick={() => {
                  setOpenId(i.id);
                }}
              >
                Openen
              </Button>
            </li>
          ))}
        </ul>
      </DataState>
    </div>
  );
}

function toInput(q: IntakeQuestion, value: AnswerValue | undefined): string {
  if (value === undefined) return '';
  return Array.isArray(value) ? value.join('\n') : String(value);
}

function IntakeEditor({
  clientId,
  intakeId,
  canWrite,
  onClose,
}: {
  clientId: string;
  intakeId: string;
  canWrite: boolean;
  onClose: () => void;
}) {
  const detail = useAsync(() => client.getIntake(clientId, intakeId), [clientId, intakeId]);
  return (
    <div className="stack">
      <Button variant="secondary" onClick={onClose}>
        Terug naar de intakes
      </Button>
      <DataState status={detail.status} error={detail.error} onRetry={detail.reload}>
        {detail.data ? (
          <Form
            key={detail.data.id + detail.data.status}
            detail={detail.data}
            clientId={clientId}
            canWrite={canWrite}
            reload={detail.reload}
          />
        ) : null}
      </DataState>
    </div>
  );
}

function Form({
  detail,
  clientId,
  canWrite,
  reload,
}: {
  detail: IntakeDetail;
  clientId: string;
  canWrite: boolean;
  reload: () => void;
}) {
  const initial = Object.fromEntries(detail.answers.map((a) => [a.questionKey, a.value]));
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(
      detail.questions.map((q) => [q.questionKey, toInput(q, initial[q.questionKey])]),
    ),
  );
  const action = useAction();
  const editable = canWrite && ['open', 'draft'].includes(detail.status);

  function payload() {
    return detail.questions
      .filter((q) => (values[q.questionKey] ?? '') !== '')
      .map((q) => {
        const raw = values[q.questionKey] ?? '';
        let value: AnswerValue = raw;
        if (q.answerType === 'number') value = Number(raw);
        if (q.answerType === 'boolean') value = raw === 'true';
        if (q.answerType === 'multi_choice') value = raw.split('\n').filter(Boolean);
        return { questionKey: q.questionKey, value };
      });
  }
  async function save() {
    if (await action.run(() => client.saveIntakeAnswers(clientId, detail.id, payload()))) reload();
  }
  async function submit() {
    if (
      await action.run(async () => {
        await client.saveIntakeAnswers(clientId, detail.id, payload());
        await client.submitIntake(clientId, detail.id);
      })
    )
      reload();
  }
  async function complete() {
    if (await action.run(() => client.completeIntake(clientId, detail.id))) reload();
  }

  return (
    <div className="card stack">
      <h2>
        Intake <Badge>{label(INTAKE_STATUS_LABELS, detail.status)}</Badge>
      </h2>
      <ErrorNotice error={action.error} />
      {detail.questions.map((q) => (
        <Field
          key={q.questionKey}
          label={`${q.questionText}${q.required ? ' *' : ''}`}
          hint={
            q.helpText ?? (q.answerType === 'multi_choice' ? 'Eén antwoord per regel' : undefined)
          }
        >
          {(c) =>
            q.answerType === 'long_text' || q.answerType === 'multi_choice' ? (
              <textarea
                className="input"
                disabled={!editable}
                value={values[q.questionKey] ?? ''}
                onChange={(e) => {
                  setValues({ ...values, [q.questionKey]: e.target.value });
                }}
                {...c}
              />
            ) : q.answerType === 'boolean' || q.answerType === 'single_choice' ? (
              <select
                className="input"
                disabled={!editable}
                value={values[q.questionKey] ?? ''}
                onChange={(e) => {
                  setValues({ ...values, [q.questionKey]: e.target.value });
                }}
                {...c}
              >
                <option value="">Geen antwoord</option>
                {q.answerType === 'boolean' ? (
                  <>
                    <option value="true">Ja</option>
                    <option value="false">Nee</option>
                  </>
                ) : (
                  q.options.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))
                )}
              </select>
            ) : (
              <input
                className="input"
                type={
                  q.answerType === 'number' ? 'number' : q.answerType === 'date' ? 'date' : 'text'
                }
                disabled={!editable}
                value={values[q.questionKey] ?? ''}
                onChange={(e) => {
                  setValues({ ...values, [q.questionKey]: e.target.value });
                }}
                {...c}
              />
            )
          }
        </Field>
      ))}
      <div className="btn-group">
        {editable ? (
          <>
            <Button variant="secondary" disabled={action.busy} onClick={() => void save()}>
              Opslaan
            </Button>
            <Button disabled={action.busy} onClick={() => void submit()}>
              Indienen
            </Button>
          </>
        ) : null}
        {canWrite && detail.status === 'submitted' ? (
          <Button disabled={action.busy} onClick={() => void complete()}>
            Markeren als beoordeeld
          </Button>
        ) : null}
      </div>
    </div>
  );
}
