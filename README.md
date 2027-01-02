<p align="center">
  <img src="./docs/cuepilot-banner.svg" alt="CuePilot — AI-Directed Demo Studio" width="100%" />
</p>

<h1 align="center">CuePilot</h1>

<p align="center">
  <strong>Voice-Directed Demo Studio for macOS</strong><br />
  Record cinematic product walkthroughs and run live demos without touching your mouse.
</p>

<p align="center">
  <a href="#-quick-start"><img src="https://img.shields.io/badge/Quick%20Start-5%20min-6366F1?style=for-the-badge&logo=rocket&logoColor=white" alt="Quick Start" /></a>
  <img src="https://img.shields.io/badge/macOS-Apple%20Silicon%20%2B%20Intel-18181B?style=for-the-badge&logo=apple&logoColor=white" alt="macOS" />
  <img src="https://img.shields.io/badge/Electron-Desktop-18181B?style=for-the-badge&logo=electron&logoColor=9FEAF9" alt="Electron" />
  <img src="https://img.shields.io/badge/React%20%2B%20TypeScript-Vite-18181B?style=for-the-badge&logo=react&logoColor=61DAFB" alt="React + TypeScript" />
  <img src="https://img.shields.io/badge/Apple%20Speech-On--Device-18181B?style=for-the-badge&logo=apple&logoColor=10B981" alt="Apple Speech On-Device" />
  <img src="https://img.shields.io/badge/FFmpeg-1080p%2060fps-18181B?style=for-the-badge&logo=ffmpeg&logoColor=007808" alt="FFmpeg 1080p 60fps" />
  <img src="https://img.shields.io/badge/Tests-81%20Passing-10B981?style=for-the-badge&logo=vitest&logoColor=white" alt="81 Tests Passing" />
</p>

<p align="center">
  <a href="#-why-cuepilot">Why CuePilot</a> •
  <a href="#-core-features">Core Features</a> •
  <a href="#-how-it-works">Architecture</a> •
  <a href="#-quick-start">Quick Start</a> •
  <a href="#-script-cue-syntax">Script Syntax</a> •
  <a href="#-keyboard-shortcuts">Shortcuts</a> •
  <a href="#-development--testing">Testing</a>
</p>

---

## ✨ Why CuePilot?

Recording polished product demos usually means juggling a script, clicking tiny UI buttons on cue, re-recording when you stumble, and spending an hour adding zooms in post.

**CuePilot** turns your voice into the director:

1. **Write** your walkthrough script with natural inline action cues like `[click Billing tab, zoom 1.6x]`.
2. **Map** every cue offline with **Gemini Computer Use + Playwright** into verified DOM selectors and bounding boxes—then auto-reset the page to your starting screen.
3. **Speak** naturally while reading the floating teleprompter. **Gemini Decisions API (`gemini-decision-2`)** evaluates rolling audio + viewport frames in **<200ms**, gliding a humanized Bezier cursor, clicking, typing, and zooming right on beat—even if you paraphrase or ad-lib.
4. **Export** a silky **1080p 60fps MP4** with Screen Studio-style spring-smoothed zoom/pan curves, crisp vector cursors, and click ripples via bundled `ffmpeg-static`.

---

## 🚀 Core Features

| Capability | What It Does |
| :--- | :--- |
| 🎬 **Scripted Choreography** | Inline `[action]` parser extracts clicks, hovers, scrolls, humanized typing, and zoom levels directly from your markdown teleprompter script. |
| 🧠 **Offline AI Prep Engine** | Resolves natural-language cues against the live embedded Chromium `<webview>` via **Gemini Computer Use** (`gemini-2.5-computer-use-preview`) + Playwright CDP, stepping through tabs/modals and resetting cleanly back to start. |
| ⚡ **Sub-200ms Live Conductor** | Streams rolling 2.5s 16kHz PCM audio chunks (sliding every 400ms) + `640×360` viewport frames to **Gemini Decisions API (`gemini-decision-2`)** with parallel `choice` + `noul` guardrails (negation blocking, UI readiness check, 1.5s cooldown). |
| 🪟 **Dual-Mode Teleprompter** | Docked unobtrusively above the 16:9 stage or popped out into a frameless, always-on-top translucent window positioned right under your webcam (`setContentProtection(true)` on macOS so recordings stay clean). |
| 🖱️ **Humanized Motion & Smart Zoom** | Cubic Bezier cursor paths with ease-in-out timing, ~45ms humanized keystroke cadence, and automatic pan-merging when consecutive zooms happen within `2.5s`. |
| 🎞️ **Non-Destructive 60fps MP4 Studio** | Captures a clean unzoomed `1920×1080` stream alongside `TimelineEvent[]`, provides an interactive collapsible timeline to trim/add zoom blocks, and composites vector cursors + spring camera motion into H.264 MP4 via `ffmpeg-static`. |
| 🧪 **Built-in Demo App & Zero-Key Sim** | Ships with an interactive SaaS showcase (**Acme Cloud**) and offline **Simulation Mode** so you can rehearse and test every workflow immediately without an API key or microphone. |
| 👁️ **Experimental Gaze Mode (Opt-In)** | Optional webcam eye-tracking spotlight (`@mediapipe/tasks-vision` + 9-point ridge regression + One-Euro filter) tucked behind **Settings → Hands-Free Gaze Mode (Experimental)** (`off` by default). |

---

## 🏗️ How It Works

```mermaid
flowchart LR
    Script["📝 Script + Inline Cues"] --> Parser["script-parser.ts"]
    Parser --> Prep["🧠 Prep Engine\nGemini Computer Use + Playwright"]
    Prep --> Actions["✅ Verified Selectors & Bounding Boxes"]

    Mic["🎙️ Mic (2.5s PCM / 400ms)"] --> Conductor["⚡ Live Conductor\nGemini Decisions API (v1beta)"]
    Frame["🖼️ 640×360 Viewport Frame"] --> Conductor
    Actions --> Conductor

    Conductor -- "confidence ≥ 0.90\nnot negated & UI ready" --> Motion["🖱️ Motion Engine\nBezier Cursor + Humanized Typing"]
    Motion --> Webview["🌐 1920×1080 Embedded Webview (CDP)"]
    Motion --> Timeline["📊 TimelineEvent[] + Smart Zoom Keyframes"]
    Webview --> Recorder["🎥 Clean 1080p Capture"]
    Recorder --> Export["🎞️ Offscreen Canvas + ffmpeg-static\n1080p 60fps H.264 MP4"]
    Timeline --> Export
```

---

## 📦 Download (macOS)

Download the latest pre-built macOS installer from **[GitHub Releases](../../releases/latest)**:

| Platform | Installer | Architecture |
| :--- | :--- | :--- |
| **macOS** | `CuePilot-x.y.z-arm64.dmg` | Apple Silicon (M1 / M2 / M3 / M4) |
| **macOS** | `CuePilot-x.y.z-x64.dmg` | Intel Mac |

> **macOS-Only Focus:** CuePilot is currently built and maintained exclusively for **macOS** to take full advantage of native Apple Speech Recognition (~80ms real-time word tracking), native unified titlebars, and `setContentProtection` floating teleprompter windows.
>
> **macOS Gatekeeper Note (Unsigned Open-Source Builds):** If macOS says *"CuePilot cannot be opened because the developer cannot be verified"*, drag `CuePilot.app` into `/Applications` and run:
> ```bash
> xattr -cr /Applications/CuePilot.app
> ```
>
> **API Key Setup (Optional BYOK):** On-device macOS Speech Recognition and teleprompter tracking work 100% locally with zero API keys. Open **Settings (⚙)** to optionally add Gemini, OpenAI, Anthropic, local Ollama (for AI script generation), or ElevenLabs (for AI voiceover & instant voice cloning).

---

## ⚡ Quick Start (Run from Source)

### Prerequisites
- **macOS** (Apple Silicon or Intel, with Xcode Command Line Tools for `swiftc`)
- **Node.js** `24+`
- *(Optional)* A **Gemini, OpenAI, Anthropic, Ollama, or ElevenLabs** key — CuePilot works locally with zero keys out of the box.

### Install & Launch

```bash
git clone https://github.com/SadmanYasar/cuepilot.git
cd cuepilot
npm install
cp .env.example .env
```

Add your key to `.env` (or paste it later inside the in-app **Settings** modal):

```env
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_COMPUTER_USE_MODEL=gemini-2.5-computer-use-preview
GEMINI_DECISIONS_MODEL=gemini-decision-2
CDP_PORT=9222
DECISIONS_CONFIDENCE_THRESHOLD=0.90
```

Launch CuePilot:

```bash
npm run dev
```

### 3-Step Studio Workflow
1. **Write Script** — Load any website in the top address bar (or use the built-in **Sample App — Acme Cloud**) and edit your talking points with inline `[action]` cues.
2. **Map Actions** — Click **Map Actions** to resolve every cue against the live page and preview/adjust zoom sliders.
3. **Record & Export** — Hit **Record**, present naturally with the Teleprompter, tweak zoom blocks on the bottom timeline, and click **Export** for a 1080p 60fps MP4.

---

## 📝 Script Cue Syntax

Embed cues naturally inside square brackets anywhere in your script (or use the **+ Click / + Zoom / + Type** quick-insert buttons):

```markdown
Welcome to Acme Cloud. First, let's check our live metrics [click Analytics tab, zoom 1.6x]
and highlight how recurring revenue is trending [hover Segment Bars chart, zoom 1.5x].

Next, let's open our plan settings [click Billing tab, zoom 1.6x],
launch the upgrade flow [click Upgrade Plan button, zoom 1.8x],
and apply a launch discount [type "CUEPILOT50" into promo code, zoom 1.7x].
```

Supported action verbs: `click`, `hover`, `type "..." into ...`, `scroll down/up <px>`, and `zoom <N>x on ...`.

---

## ⌨️ Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `⌘ Enter` / `Ctrl+Enter` | Manually trigger the next cue beat |
| `⌘ →` / `Ctrl+→` | Skip the current beat |
| `⌘ P` / `Ctrl+P` | Pause or resume teleprompter voice scrolling |
| `⌘ C` / `⌘ V` / `⌘ Z` | Native macOS text editing across script & URL bar |

---

## 📂 Repository Structure

```text
cuepilot/
├── electron/
│   ├── main.ts                 # Electron main process, native macOS window, IPC router
│   ├── preload.ts              # Typed contextBridge API (window.cuepilot)
│   ├── cdp-controller.ts       # Playwright CDP bridge to embedded 1920×1080 <webview>
│   └── ffmpeg-exporter.ts      # Bundled ffmpeg-static 1080p60 H.264 MP4 pipe encoder
├── src/
│   ├── core/
│   │   ├── script-parser.ts    # Inline [action] cue parser & teleprompter beat segmenter
│   │   ├── prep-engine.ts      # Gemini Computer Use + Playwright selector compiler
│   │   ├── decisions-client.ts # Gemini Decisions API (v1beta) + rolling 2.5s PCM buffer
│   │   ├── motion-engine.ts    # Cubic Bezier cursor paths, smart zoom merge, spring camera
│   │   ├── recorder.ts         # Clean 1080p capture & 60fps Offscreen Canvas compositor
│   │   └── gaze-tracker.ts     # Optional MediaPipe FaceLandmarker + 9-pt ridge regression
│   ├── store/
│   │   └── studio-store.ts     # Reactive Zustand studio store + localStorage persistence
│   ├── components/
│   │   ├── StudioLayout.tsx    # Native macOS unified titlebar + guided 3-step studio UI
│   │   ├── Teleprompter.tsx    # Docked & detachable always-on-top frosted teleprompter
│   │   ├── StageOverlay.tsx    # Live SVG cursor, click ripples, and spring zoom preview
│   │   ├── TimelineEditor.tsx  # Auto-collapsing interactive zoom keyframe timeline
│   │   ├── ExportModal.tsx     # Spring presets, cursor styles, & 1080p60 MP4 export
│   │   ├── SettingsModal.tsx   # API keys, model IDs, thresholds, & experimental flags
│   │   └── GazeCalibrator.tsx  # Experimental 9-point webcam calibration flow
│   └── types/
│       └── schema.ts           # Shared TypeScript interfaces & IPC contracts
├── public/demo-saas/           # Built-in interactive SaaS walkthrough target (Acme Cloud)
├── tests/                      # Vitest unit suites, UX layout audit, & Electron E2E suite
└── docs/cuepilot-banner.svg    # Project hero banner artwork
```

---

## 🧪 Development & Testing

```bash
npm run typecheck                  # TypeScript verification (renderer + Electron main)
npm run build                      # Production Vite + Electron bundle
npm test                           # Run all 13 Vitest suites (81 tests)
node tests/e2e/verify-milestones.mjs # Run live Electron + Playwright CDP + MP4 probe E2E
```

### Configuration Reference

| Variable | Default | Description |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | *(empty)* | Gemini API key (enables live Computer Use & Decisions API; empty = Simulation Mode) |
| `GEMINI_COMPUTER_USE_MODEL` | `gemini-2.5-computer-use-preview` | Model used during offline **Map Actions** pass |
| `GEMINI_DECISIONS_MODEL` | `gemini-decision-2` | Sub-200ms `v1beta` Decisions API model for live audio/frame gating |
| `CDP_PORT` | `9222` | Starting port for Electron remote debugging (auto-probes if busy) |
| `DECISIONS_CONFIDENCE_THRESHOLD` | `0.90` | Minimum confidence required to fire a scripted cue |
| `CUEPILOT_EXPERIMENTAL_GAZE` | `0` | Set to `1` to opt into experimental Hands-Free Gaze mode at launch |

---

<p align="center">
  <sub>Built with Electron, Playwright, React, Tailwind CSS, FFmpeg, and Gemini AI.</sub>
</p>
