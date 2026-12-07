import type { ReactNode } from 'react';

export const metadata = { title: 'LivCoach Admin' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="nl">
      <body>{children}</body>
    </html>
  );
}
