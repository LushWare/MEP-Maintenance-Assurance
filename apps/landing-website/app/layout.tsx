import type { Metadata, Viewport } from 'next';
import { Plus_Jakarta_Sans } from 'next/font/google';
import type { ReactNode } from 'react';
import { site } from '@/lib/site';
import './globals.css';

const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-jakarta',
});

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: 'HVACtor · Assurance of HVAC & MEP for Critical Facilities',
  description: site.description,
  openGraph: {
    title: 'HVACtor · Assurance of HVAC & MEP for Critical Facilities',
    description: site.description,
    type: 'website',
    images: [{ url: '/brand/hvactor-logo.png', width: 512, height: 512, alt: 'HVACtor logo' }],
  },
};

export const viewport: Viewport = { themeColor: '#022044' };

/** Marks the page as scripted before first paint, so scroll-reveal never hides content without JS. */
const JS_FLAG = `document.documentElement.classList.add('js')`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={jakarta.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: JS_FLAG }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
