import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'CuePilot — AI-Directed Demo Studio for macOS, Windows & Linux',
  description:
    'Record cinematic product walkthroughs and run live demos without touching the mouse. Voice-tracked teleprompter, Gemini 4 Computer Use, sub-200ms Decisions API, and 1080p 60fps MP4 export.',
  openGraph: {
    title: 'CuePilot — AI-Directed Demo Studio',
    description: 'Speak your demo. Your app moves on cue. Free and open source under GPL-3.0.',
    type: 'website',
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
