'use client';

import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowDownToLine,
  Check,
  Copy,
  Download,
  Film,
  Github,
  HelpCircle,
  Lock,
  MessageSquareText,
  Mic,
  MousePointerClick,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import { Spotlight } from '@/components/ui/spotlight';
import { ContainerScroll } from '@/components/ui/container-scroll-animation';
import { TracingBeam } from '@/components/ui/tracing-beam';
import { BentoGrid, BentoGridItem } from '@/components/ui/bento-grid';
import { BackgroundBeams } from '@/components/ui/background-beams';
import { CuePilotPreview } from '@/components/CuePilotPreview';
import { CuePilotLogo } from '@/components/CuePilotLogo';

const RELEASES_URL = 'https://github.com/SadmanYasar/cuepilot/releases/latest';
const REPO_URL = 'https://github.com/SadmanYasar/cuepilot';
const XATTR_CMD = 'xattr -cr /Applications/CuePilot.app';

type OsLabel = 'macOS' | 'Windows' | 'Linux';

const WORKFLOW_STEPS = [
  {
    step: '01',
    title: 'Write your script with inline cues',
    subtitle: 'Natural English — no selectors, no coordinates.',
    description:
      'Drop bracketed cues like [click billing tab, zoom 1.6x] directly inside your talking points. CuePilot parses every beat into a clean checklist alongside your teleprompter.',
    image: '/cuepilot/assets/layers/scene2-map.webp',
    badge: 'Scripted Mode',
    points: ['Markdown-friendly inline tags', 'Editable zoom levels per beat', 'Works even when you ad-lib'],
  },
  {
    step: '02',
    title: 'Map the live page with Gemini 4',
    subtitle: 'Offline AI pass compiles deterministic Playwright selectors.',
    description:
      'Click Map Actions once. Gemini Computer Use inspects the live embedded Chromium view, resolves each cue to a verified selector and bounding box, and steps through state changes automatically.',
    image: '/cuepilot/assets/layers/scene3-speak.webp',
    badge: 'Verified Selectors',
    points: ['Zero OS accessibility prompts', 'Live preview & manual re-pick', 'State-aware across modals & tabs'],
  },
  {
    step: '03',
    title: 'Speak naturally. Export at 60fps.',
    subtitle: 'Sub-200ms audio conductor + cinematic auto-zoom.',
    description:
      'Read your teleprompter hands-free. Gemini Decisions API triggers humanized Bezier cursor glides only when you mean it—then CuePilot renders a crisp 1080p 60fps MP4 with smooth spring zooms.',
    image: '/cuepilot/assets/layers/scene4-export.webp',
    badge: 'Export Studio',
    points: ['Negation & UI-ready guardrails', 'Editable camera zoom keyframes', 'Synced mic audio + WebM/MP4'],
  },
];

const PLATFORMS = [
  {
    name: 'macOS (Apple Silicon)',
    detail: 'M1 / M2 / M3 / M4 · .dmg',
    tag: 'Recommended',
    url: RELEASES_URL,
  },
  {
    name: 'macOS (Intel)',
    detail: 'x86_64 · .dmg',
    tag: 'Universal',
    url: RELEASES_URL,
  },
  {
    name: 'Windows',
    detail: 'Windows 10/11 · .exe installer',
    tag: 'x64',
    url: RELEASES_URL,
  },
  {
    name: 'Linux',
    detail: 'Ubuntu, Fedora, Arch · .AppImage',
    tag: 'x64',
    url: RELEASES_URL,
  },
];

const FAQS = [
  {
    q: 'Do I need to pay for a CuePilot subscription?',
    a: 'No. CuePilot is free and open source under GPL-3.0. You bring your own Gemini API key stored locally on your machine.',
  },
  {
    q: 'Why does macOS say the app is from an unidentified developer?',
    a: 'Community builds are not yet notarized with a paid Apple Developer certificate. After dragging CuePilot to Applications, run the one-line xattr command in the All Platforms modal to open it normally.',
  },
  {
    q: 'What happens if I paraphrase or pause while speaking?',
    a: 'The live Decisions API evaluates semantic intent from rolling 2.5-second audio windows rather than exact keyword matching. It also checks negation ("don’t click this yet") and UI visibility before firing.',
  },
  {
    q: 'Can I edit the zoom keyframes after recording?',
    a: 'Yes. Every automated click logs a timestamped event on the Camera Timeline. You can drag, delete, or add zoom keyframes before exporting to 1080p 60fps MP4.',
  },
];

export default function HomePage() {
  const [osLabel, setOsLabel] = useState<OsLabel>('macOS');
  const [showPlatforms, setShowPlatforms] = useState(false);
  const [showFaq, setShowFaq] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  useEffect(() => {
    const ua = navigator.userAgent.toLowerCase();
    if (ua.includes('win')) setOsLabel('Windows');
    else if (ua.includes('linux')) setOsLabel('Linux');
    else setOsLabel('macOS');
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowPlatforms(false);
        setShowFaq(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(XATTR_CMD);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      // Fallback ignored in restricted clipboard contexts
    }
  };

  return (
    <main className="relative min-h-screen overflow-x-clip bg-[#09090b] text-zinc-100">
      {/* Subtle global dot background */}
      <div className="pointer-events-none fixed inset-0 bg-dot-subtle opacity-35" />

      {/* Floating glass navbar */}
      <header className="fixed top-4 inset-x-0 z-40 px-4">
        <nav
          aria-label="Primary"
          className="mx-auto max-w-4xl flex items-center justify-between gap-4 rounded-full border border-white/[0.09] bg-[#0e0e12]/75 px-4 py-2 backdrop-blur-xl shadow-[0_10px_40px_rgba(0,0,0,0.45)]"
        >
          <a href="#top" className="flex items-center gap-2.5 text-sm font-semibold tracking-tight text-white">
            <CuePilotLogo size={26} className="shrink-0 drop-shadow-[0_0_12px_rgba(99,102,241,0.45)]" />
            <span>CuePilot</span>
          </a>

          <div className="hidden sm:flex items-center gap-6 text-xs font-medium text-zinc-400">
            <a href="#workflow" className="hover:text-white transition-colors">
              Workflow
            </a>
            <a href="#features" className="hover:text-white transition-colors">
              Features
            </a>
            <button
              type="button"
              onClick={() => setShowFaq(true)}
              className="hover:text-white transition-colors"
            >
              FAQ
            </button>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
              aria-label="GitHub repository"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.1] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.1] hover:text-white transition-colors"
            >
              <Github className="h-4 w-4" />
            </a>
            <a
              href={RELEASES_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400 transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download</span>
            </a>
          </div>
        </nav>
      </header>

      {/* Hero with Spotlight + ContainerScroll 3D MacBook */}
      <section id="top" className="relative overflow-hidden">
        <Spotlight className="-top-40 left-0 md:left-48 md:-top-24" fill="#6366f1" />
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[560px] bg-gradient-to-b from-indigo-500/[0.08] via-transparent to-transparent" />

        <ContainerScroll
          titleComponent={
            <div className="relative z-10 flex flex-col items-center">
              <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-indigo-400/25 bg-indigo-500/10 px-3.5 py-1 text-xs font-medium text-indigo-200">
                <Sparkles className="h-3.5 w-3.5" />
                <span>AI-Directed Demo Studio · Open Source GPL-3.0</span>
              </div>

              <h1 className="text-4xl sm:text-5xl md:text-6xl font-bold tracking-[-0.04em] leading-[1.06] bg-gradient-to-b from-white via-zinc-100 to-zinc-400 bg-clip-text text-transparent">
                Record cinematic product demos
                <br />
                without touching the mouse.
              </h1>

              <p className="mt-5 max-w-2xl text-sm sm:text-base md:text-lg text-zinc-400 leading-relaxed">
                Write inline cues in your teleprompter. Gemini maps every selector offline, listens as you speak,
                glides the cursor on Bezier curves, and exports 60fps zoom-synced MP4s.
              </p>

              <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                <a
                  href={RELEASES_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-semibold text-zinc-950 shadow-[0_0_32px_rgba(255,255,255,0.18)] hover:bg-zinc-200 transition-colors"
                >
                  <ArrowDownToLine className="h-4 w-4" />
                  <span>Download for {osLabel}</span>
                </a>
                <button
                  type="button"
                  onClick={() => setShowPlatforms(true)}
                  className="inline-flex items-center gap-2 rounded-full border border-white/[0.14] bg-white/[0.04] px-5 py-3 text-sm font-medium text-zinc-200 hover:bg-white/[0.09] transition-colors"
                >
                  <span>All Platforms</span>
                </button>
              </div>
            </div>
          }
        >
          <CuePilotPreview />
        </ContainerScroll>
      </section>

      {/* TracingBeam 3-Step Workflow */}
      <section id="workflow" className="relative py-20 md:py-28 border-t border-white/[0.06]">
        <div className="max-w-4xl mx-auto px-4 text-center mb-14">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-indigo-300">How It Works</p>
          <h2 className="mt-3 text-3xl md:text-5xl font-bold tracking-[-0.03em] text-white">
            From script to 60fps demo in three beats.
          </h2>
        </div>

        <TracingBeam>
          <div className="space-y-8 md:space-y-12">
            {WORKFLOW_STEPS.map((item, idx) => (
              <motion.article
                key={item.step}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.5, delay: idx * 0.05, ease: [0.22, 1, 0.36, 1] }}
                className="group relative overflow-hidden rounded-3xl border border-white/[0.09] bg-[#101014] p-6 md:p-8"
              >
                <img
                  src={item.image}
                  alt=""
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-25 transition-all duration-700 group-hover:scale-105 group-hover:opacity-35"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0c0c10] via-[#0c0c10]/88 to-[#0c0c10]/55" />

                <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
                  <div className="max-w-xl">
                    <div className="flex items-center gap-3 mb-3">
                      <span className="font-mono text-xs font-semibold text-indigo-300">{item.step}</span>
                      <span className="rounded-full border border-indigo-400/25 bg-indigo-500/10 px-2.5 py-0.5 text-[11px] font-medium text-indigo-200">
                        {item.badge}
                      </span>
                    </div>
                    <h3 className="text-2xl font-semibold tracking-[-0.02em] text-white">{item.title}</h3>
                    <p className="mt-1 text-sm font-medium text-zinc-300">{item.subtitle}</p>
                    <p className="mt-3 text-sm leading-relaxed text-zinc-400">{item.description}</p>
                  </div>

                  <ul className="space-y-2 shrink-0 md:min-w-[220px]">
                    {item.points.map((pt) => (
                      <li
                        key={pt}
                        className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-xs text-zinc-200 backdrop-blur-sm"
                      >
                        <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </motion.article>
            ))}
          </div>
        </TracingBeam>
      </section>

      {/* BentoGrid Features */}
      <section id="features" className="relative py-20 md:py-28 px-4 border-t border-white/[0.06]">
        <div className="max-w-4xl mx-auto text-center mb-14">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-indigo-300">Architecture</p>
          <h2 className="mt-3 text-3xl md:text-5xl font-bold tracking-[-0.03em] text-white">
            Engineered to feel effortless on camera.
          </h2>
          <p className="mt-4 text-sm md:text-base text-zinc-400 max-w-2xl mx-auto">
            Deterministic Playwright control paired with low-latency Gemini audio decisions and local-first media export.
          </p>
        </div>

        <BentoGrid>
          <BentoGridItem
            className="md:col-span-2"
            title="Gemini 4 Computer Use Prep Engine"
            description="Compiles plain-English cues into stable Playwright selectors, fallback coordinates, and bounding boxes against your live app before you hit record."
            icon={<Wand2 className="h-5 w-5" />}
            badge="Offline Pass"
            bgImage="/cuepilot/assets/layers/scene2-map.webp"
          />
          <BentoGridItem
            title="Sub-200ms Decisions API"
            description="Evaluates rolling 2.5s microphone audio + viewport frames with negation and visibility guardrails so accidental triggers stay near zero."
            icon={<Mic className="h-5 w-5" />}
            badge="Real-Time"
            bgImage="/cuepilot/assets/layers/scene3-speak.webp"
          />
          <BentoGridItem
            title="Floating Teleprompter"
            description="Resizable docked bar or translucent detached overlay that highlights your active beat and remembers its screen position."
            icon={<MessageSquareText className="h-5 w-5" />}
          />
          <BentoGridItem
            className="md:col-span-2"
            title="Humanized Bezier Cursor & 60fps MP4 Export"
            description="Replaces robotic teleports with smooth cubic Bezier cursor paths, click ripples, spring-eased camera zooms, and synced audio rendering right on your machine."
            icon={<Film className="h-5 w-5" />}
            badge="Export Studio"
            bgImage="/cuepilot/assets/layers/scene4-export.webp"
          />
          <BentoGridItem
            className="md:col-span-2"
            title="Precision Clicks Without OS Permissions"
            description="Playwright drives the embedded Chromium viewport over CDP—no macOS Accessibility dialogs or fragile screen-coordinate macros."
            icon={<MousePointerClick className="h-5 w-5" />}
          />
          <BentoGridItem
            title="Local-First & Open Source"
            description="GPL-3.0 licensed. Your scripts, recordings, and Gemini API keys stay stored locally on disk."
            icon={<Lock className="h-5 w-5" />}
            badge="GPL-3.0"
            bgImage="/cuepilot/assets/layers/scene5-finale.webp"
          />
        </BentoGrid>
      </section>

      {/* Finale CTA with BackgroundBeams */}
      <section className="relative overflow-hidden py-24 md:py-32 px-4 border-t border-white/[0.06]">
        <BackgroundBeams />
        <img
          src="/cuepilot/assets/layers/scene5-finale.webp"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-20"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#09090b] via-[#09090b]/70 to-[#09090b]" />

        <div className="relative z-10 max-w-3xl mx-auto text-center">
          <h2 className="text-3xl md:text-5xl font-bold tracking-[-0.03em] text-white">
            Stop re-recording takes for a missed click.
          </h2>
          <p className="mt-4 text-sm md:text-base text-zinc-400">
            Download CuePilot for free and ship your next product walkthrough in one take.
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <a
              href={RELEASES_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-full bg-indigo-500 px-7 py-3.5 text-sm font-semibold text-white shadow-[0_0_40px_rgba(99,102,241,0.4)] hover:bg-indigo-400 transition-colors"
            >
              <ArrowDownToLine className="h-4 w-4" />
              <span>Download for {osLabel}</span>
            </a>
            <button
              type="button"
              onClick={() => setShowPlatforms(true)}
              className="inline-flex items-center gap-2 rounded-full border border-white/[0.14] bg-white/[0.05] px-5 py-3.5 text-sm font-medium text-zinc-200 hover:bg-white/[0.1] transition-colors"
            >
              <span>All Platforms</span>
            </button>
            <button
              type="button"
              onClick={() => setShowFaq(true)}
              className="inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-transparent px-4 py-3.5 text-sm font-medium text-zinc-300 hover:text-white transition-colors"
            >
              <HelpCircle className="h-4 w-4" />
              <span>FAQ</span>
            </button>
          </div>

          <div className="mt-10 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-zinc-500">
            <span>GPL-3.0 Open Source</span>
            <span>·</span>
            <span>macOS · Windows · Linux</span>
            <span>·</span>
            <span>Local-First API Keys</span>
          </div>
        </div>
      </section>

      <footer className="border-t border-white/[0.06] py-8 px-4">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-zinc-500">
          <span className="flex items-center gap-2">
            <CuePilotLogo size={18} className="shrink-0" />
            <span>© {new Date().getFullYear()} CuePilot · Built by Sadman Yasar</span>
          </span>
          <div className="flex items-center gap-5">
            <a href={REPO_URL} target="_blank" rel="noreferrer" className="hover:text-zinc-200 transition-colors">
              GitHub
            </a>
            <a href={RELEASES_URL} target="_blank" rel="noreferrer" className="hover:text-zinc-200 transition-colors">
              Releases
            </a>
            <button type="button" onClick={() => setShowFaq(true)} className="hover:text-zinc-200 transition-colors">
              FAQ
            </button>
          </div>
        </div>
      </footer>

      {/* All Platforms Modal */}
      <AnimatePresence>
        {showPlatforms && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            onClick={() => setShowPlatforms(false)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="platforms-title"
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.2 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg rounded-2xl border border-white/[0.12] bg-[#111115] p-6 shadow-2xl"
            >
              <div className="flex items-center justify-between mb-5">
                <div>
                  <h3 id="platforms-title" className="text-lg font-semibold text-white">
                    Download CuePilot
                  </h3>
                  <p className="text-xs text-zinc-400">Latest release builds from GitHub Releases</p>
                </div>
                <button
                  type="button"
                  aria-label="Close modal"
                  onClick={() => setShowPlatforms(false)}
                  className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-2.5">
                {PLATFORMS.map((p) => (
                  <a
                    key={p.name}
                    href={p.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.03] px-4 py-3 hover:border-indigo-400/40 hover:bg-indigo-500/[0.06] transition-colors"
                  >
                    <div>
                      <div className="text-sm font-medium text-zinc-100">{p.name}</div>
                      <div className="text-xs text-zinc-400">{p.detail}</div>
                    </div>
                    <span className="rounded-full border border-white/[0.12] bg-white/[0.05] px-2.5 py-0.5 text-[11px] font-medium text-zinc-300">
                      {p.tag}
                    </span>
                  </a>
                ))}
              </div>

              <div className="mt-5 rounded-xl border border-amber-400/20 bg-amber-500/[0.06] p-3.5">
                <p className="text-xs font-medium text-amber-200 mb-2">
                  First launch on macOS (unsigned community build):
                </p>
                <div className="flex items-center justify-between gap-2 rounded-lg bg-black/50 px-3 py-2 font-mono text-[11px] text-zinc-200">
                  <code className="truncate">{XATTR_CMD}</code>
                  <button
                    type="button"
                    onClick={copyCommand}
                    className="shrink-0 inline-flex items-center gap-1 rounded-md border border-white/[0.12] bg-white/[0.06] px-2 py-1 text-[11px] font-sans text-zinc-200 hover:bg-white/[0.12]"
                  >
                    {copiedCmd ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedCmd ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* FAQ Modal */}
      <AnimatePresence>
        {showFaq && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            onClick={() => setShowFaq(false)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="faq-title"
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.2 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg rounded-2xl border border-white/[0.12] bg-[#111115] p-6 shadow-2xl max-h-[85vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between mb-5">
                <h3 id="faq-title" className="text-lg font-semibold text-white">
                  Frequently Asked Questions
                </h3>
                <button
                  type="button"
                  aria-label="Close modal"
                  onClick={() => setShowFaq(false)}
                  className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-4">
                {FAQS.map((item) => (
                  <div
                    key={item.q}
                    className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-4"
                  >
                    <h4 className="text-sm font-medium text-zinc-100">{item.q}</h4>
                    <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">{item.a}</p>
                  </div>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}
