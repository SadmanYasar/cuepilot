import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'CuePilot — Voice-Directed Demo Studio for macOS, Windows & Linux',
  description:
    'Generate or paste your walkthrough script, map inline actions onto your live web app, read from a word-highlighting teleprompter with free on-device speech tracking, and export 1080p 60fps MP4 demos.',
  icons: {
    icon: [
      { url: '/cuepilot/favicon.svg', type: 'image/svg+xml' },
      { url: '/cuepilot/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/cuepilot/icon.png', sizes: '512x512', type: 'image/png' },
    ],
    shortcut: '/cuepilot/favicon-32x32.png',
    apple: [{ url: '/cuepilot/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  openGraph: {
    title: 'CuePilot — Voice-Directed Demo Studio',
    description:
      'Generate or write your script, speak naturally, and let CuePilot highlight words, glide the cursor, zoom on cue, and export 60fps MP4s. Free & open source under GPL-3.0.',
    type: 'website',
    images: [{ url: '/cuepilot/icon.png', width: 512, height: 512, alt: 'CuePilot app icon' }],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark scroll-smooth">
      <body className="min-h-screen bg-[#09090b] text-zinc-100 font-sans antialiased">
        {children}
      </body>
    </html>
  );
}
