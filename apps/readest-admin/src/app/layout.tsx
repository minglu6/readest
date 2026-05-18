import type { ReactNode } from 'react';
import AdminLayout from '@/components/AdminLayout';
import './globals.css';

export const metadata = {
  title: 'SunReader Admin',
  description: 'Sungrow enterprise library admin backend',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang='en'>
      <body>
        <AdminLayout>{children}</AdminLayout>
      </body>
    </html>
  );
}
