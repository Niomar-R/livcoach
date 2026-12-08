import { Suspense } from 'react';
import { ResetForm } from './ResetForm';

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<p role="status">Laden...</p>}>
      <ResetForm />
    </Suspense>
  );
}
