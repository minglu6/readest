import type { ReactNode } from 'react';
import './globals.css';

export const metadata = {
  title: 'Readest Admin',
  description: 'Sungrow enterprise library admin backend',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang='en'>
      <body>{children}</body>
    </html>
  );
}
