# CuePilot — AI-Directed Demo Studio

**CuePilot** is a desktop studio for recording cinematic product walkthroughs and running live demos without touching the mouse. It combines a voice-tracked teleprompter, an offline AI choreography engine (**Gemini Computer Use + Playwright**), a sub-200ms live runtime conductor (**Gemini Decisions API**), and a 60fps Screen Studio-style MP4 export compositor.

## Features

- **Scripted Choreography + Floating Teleprompter:** Write talking points with inline cues like `[click Analytics tab, zoom 1.6x]` or `[type "CUEPILOT50" into promo code, zoom 1.7x]`. CuePilot's offline Prep Engine resolves every cue into deterministic selectors and bounding boxes against the live embedded browser, then resets the page back to your starting state.
- **Sub-200ms Live Runtime Conductor (`gemini-decision-2`):** Listens to rolling 2.5-second audio chunks + viewport frames to trigger each beat as you speak—even when you paraphrase—while blocking negated/hypothetical mentions and preventing double-triggers with a 1.5s cooldown.
- **Humanized Cursor & Smart Zoom Camera:** Glides along randomized cubic Bezier paths with ease-in-out timing, humanized keystroke cadence for `type` cues, and Screen Studio-style smart zoom merging (smooth camera pans between nearby targets instead of yoyo-zooming).
- **1080p 60fps Cinematic MP4 Export:** Captures a clean raw 1080p viewport alongside `TimelineEvent[]`, lets you adjust zoom blocks on an interactive timeline, and composites vector cursors, click ripples, and spring-smoothed zoom/pan curves into an H.264 MP4 using bundled `ffmpeg-static`.
- **Built-in Demo Target & Offline Simulation Mode:** Ships with an interactive SaaS showcase (`Acme Cloud`) and a zero-key Simulation Mode so you can test and rehearse immediately without a microphone or API key.
- **Experimental Hands-Free Gaze Mode (Opt-In):** Hidden behind an experimental toggle in **Settings → Hands-Free Gaze Mode (Experimental)** (`off` by default).

## Tech Stack

- **Desktop Shell:** Electron + Vite + React + TypeScript + Tailwind CSS + Zustand
- **Browser Automation:** Playwright (`playwright-core`) connected over CDP to the embedded `<webview>`
- **AI Prep & Live Conductor:** `@google/genai` (`gemini-2.5-computer-use-preview` & `gemini-decision-2` `v1beta`)
- **Video Compositor:** Offscreen HTML5 Canvas + `fluent-ffmpeg` + `ffmpeg-static`

## Getting Started

```bash
npm install
cp .env.example .env
# Optional: add GEMINI_API_KEY in .env or inside the in-app Settings modal
npm run dev
```

## Scripts

```bash
npm run dev        # Launch CuePilot in development mode
npm run typecheck  # Run TypeScript checks for renderer & Electron main
npm run build      # Build renderer & Electron main/preload bundles
npm test           # Run Vitest unit & UX layout audit suites
```
