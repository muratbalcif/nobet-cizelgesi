import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'Nöbet Çizelgesi',
    template: '%s · Nöbet Çizelgesi',
  },
  description: 'Sağlık biriminiz için güvenli nöbet planlama çalışma alanı.',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="tr">
      <body>{children}</body>
    </html>
  );
}
