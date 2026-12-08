import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Hydrated } from '../components/Hydrated';
import './globals.css';

export const metadata: Metadata = { title: 'LivCoach' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="nl">
      <body>
        <Hydrated />
        {children}
      </body>
    </html>
  );
}
