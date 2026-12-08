import { errorDetails, errorMessage } from '../lib/errors';
import { Notice } from './Notice';

export function ErrorNotice({ error }: { error: unknown }) {
  if (!error) return null;
  const details = errorDetails(error);
  return (
    <Notice kind="error">
      {errorMessage(error)}
      {details.length > 0 ? (
        <ul>
          {details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      ) : null}
    </Notice>
  );
}
