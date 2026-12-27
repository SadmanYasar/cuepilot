/**
 * @vitest-environment jsdom
 */
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import App from '../../src/App';
import { useStudioStore } from '../../src/store/studio-store';
import type { CompiledAction, GazeCandidate, ScriptCue } from '../../src/types/schema';

const PROJECT_ROOT = process.cwd();

async function readProjectFile(...parts: string[]): Promise<string> {
  const fsModName = 'node:fs';
  const pathModName = 'node:path';
  const fs = await import(/* @vite-ignore */ fsModName);
  const path = await import(/* @vite-ignore */ pathModName);
  return fs.readFileSync(path.join(PROJECT_ROOT, ...parts), 'utf8');
}

const mockGazeCandidates: GazeCandidate[] = [
  {
    id: 'cand-analytics',
    tag: 'button',
    label: 'Analytics',
    selector: '[data-testid="tab-analytics"]',
    boundingBox: { x: 260, y: 20, width: 92, height: 34 },
    distancePx: 24,
  },
  {
    id: 'cand-billing',
    tag: 'button',
    label: 'Billing',
    selector: '[data-testid="tab-billing"]',
    boundingBox: { x: 360, y: 20, width: 82, height: 34 },
    distancePx: 98,
  },
];

function installBrowserShims() {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }

  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }

  if (!window.matchMedia) {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  }

  window.localStorage.clear();
}

function createMockCuePilotApi() {
  const api = {
    getDefaultDemoUrl: vi.fn().mockResolvedValue('http://127.0.0.1:54321/demo-saas/index.html'),
    attachWebview: vi.fn().mockResolvedValue({
      ok: true,
      url: 'http://127.0.0.1:54321/demo-saas/index.html',
      defaultDemoUrl: 'http://127.0.0.1:54321/demo-saas/index.html',
    }),
    navigate: vi.fn().mockResolvedValue({ ok: true, url: 'http://127.0.0.1:54321/demo-saas/index.html' }),
    getElementsInRadius: vi.fn().mockResolvedValue(mockGazeCandidates),
    pickElement: vi.fn().mockResolvedValue(null),
    testGlideClick: vi.fn().mockResolvedValue({
      ok: true,
      target: { x: 620, y: 320, width: 120, height: 44 },
    }),
    mapActions: vi.fn().mockImplementation(async (cues: ScriptCue[]) => {
      const actions: CompiledAction[] = cues.map((cue, idx) => ({
        cueId: cue.id,
        actionType: cue.actionType,
        selector: `[data-testid="mock-${idx + 1}"]`,
        fallbackCoords: { x: 200 + idx * 40, y: 120 + idx * 20 },
        boundingBox: { x: 160 + idx * 40, y: 100 + idx * 20, width: 100, height: 36 },
        zoomLevel: cue.zoomLevel ?? 1.5,
        verified: true,
        targetLabel: cue.rawInstruction,
      }));
      return { actions, resetComplete: true };
    }),
    executeAction: vi.fn().mockImplementation(async (action: CompiledAction) => ({
      ok: true,
      events: [
        { timestampMs: 100, type: 'zoom_in' as const, x: 300, y: 200, zoomLevel: action.zoomLevel, cueId: action.cueId },
        { timestampMs: 420, type: 'click' as const, x: 300, y: 200, zoomLevel: action.zoomLevel, cueId: action.cueId },
      ],
    })),
    evaluateAudioChunk: vi.fn().mockImplementation(async (payload: { simulatedUtterance?: string; upcomingCues?: ScriptCue[] }) => {
      const text = (payload.simulatedUtterance || '').toLowerCase();
      const negated = text.includes("don't") || text.includes('do not');
      const targetCue = payload.upcomingCues?.[0]?.id ?? 'cue-1';
      return {
        timestampMs: Date.now(),
        mode: 'scripted' as const,
        selectedOption: negated ? 'stay_idle' : targetCue,
        confidence: negated ? 0.96 : 0.95,
        probabilities: negated ? { stay_idle: 0.96 } : { [targetCue]: 0.95, stay_idle: 0.05 },
        isNegated: negated,
        noulNegated: negated ? 0.94 : 0.04,
        uiReady: true,
        noulUiReady: 0.97,
        triggerIntent: !negated,
        noulTriggerIntent: negated ? 0.08 : 0.94,
        fired: !negated,
        reason: negated ? 'Blocked: negation detected in utterance' : 'Matched active scripted cue',
        latencyMs: 14,
      };
    }),
    resetConductorCooldowns: vi.fn().mockResolvedValue(undefined),
    getCaptureSourceId: vi.fn().mockResolvedValue('mock-source'),
    captureViewportFrameJpeg: vi.fn().mockResolvedValue(''),
    startMp4ExportSession: vi.fn().mockResolvedValue({ sessionId: 'exp-1', outputPath: '/tmp/out.mp4' }),
    writeExportFrame: vi.fn().mockResolvedValue(undefined),
    finishMp4ExportSession: vi.fn().mockResolvedValue({ ok: true, outputPath: '/tmp/out.mp4', durationSec: 1, sizeBytes: 100000 }),
    saveRecordingWebm: vi.fn().mockResolvedValue({ videoPath: '/tmp/raw.webm' }),
    getSettings: vi.fn().mockResolvedValue({
      geminiApiKey: '',
      computerUseModel: 'gemini-2.5-computer-use-preview',
      decisionsModel: 'gemini-decision-2',
      cdpPort: 9222,
      confidenceThreshold: 0.9,
      simulationMode: true,
      autoResetAfterPrep: true,
      showGazeHud: true,
    }),
    updateSettings: vi.fn().mockImplementation(async (patch: Record<string, unknown>) => ({
      geminiApiKey: '',
      computerUseModel: 'gemini-2.5-computer-use-preview',
      decisionsModel: 'gemini-decision-2',
      cdpPort: 9222,
      confidenceThreshold: 0.9,
      simulationMode: true,
      autoResetAfterPrep: true,
      showGazeHud: true,
      ...patch,
    })),
    toggleDetachedTeleprompter: vi.fn().mockResolvedValue({ open: false }),
    syncTeleprompterState: vi.fn(),
    sendTeleprompterCommand: vi.fn(),
    onPrepProgress: vi.fn().mockReturnValue(() => {}),
    onCursorFrame: vi.fn().mockReturnValue(() => {}),
    onExportProgress: vi.fn().mockReturnValue(() => {}),
    onTeleprompterState: vi.fn().mockReturnValue(() => {}),
    onTeleprompterCommand: vi.fn().mockReturnValue(() => {}),
  };

  Object.defineProperty(window, 'cuepilot', {
    configurable: true,
    writable: true,
    value: api,
  });

  return api;
}

describe('CuePilot native macOS UX & layout audit', () => {
  beforeEach(() => {
    cleanup();
    installBrowserShims();
    createMockCuePilotApi();
    window.location.hash = '';
    useStudioStore.setState({
      mode: 'scripted',
      compiledActions: [],
      completedCueIds: [],
      prepStatus: 'idle',
      prepProgress: null,
      prepError: null,
      timelineEvents: [],
      zoomKeyframes: [],
      selectedKeyframeId: null,
      recordingDurationMs: 0,
      isRecording: false,
      lastDecision: null,
      decisionLogs: [],
      gazeActive: false,
      gazeCandidates: [],
      gazeStatus: 'Move pointer over stage to preview spotlight',
      teleprompterOpen: true,
      teleprompterDetached: false,
      calibratorOpen: false,
      exportOpen: false,
      settingsOpen: false,
      webviewReady: true,
      settings: {
        ...useStudioStore.getState().settings,
        experimentalGazeMode: false,
      },
    });
  });

  it('1. protects macOS traffic lights, installs app menu, and pads GazeCalibrator header', async () => {
    const { container } = render(<App />);
    const header = container.querySelector('header');
    expect(header).not.toBeNull();
    expect(header!.className).toContain('pl-[88px]');
    expect(header!.className).toContain('app-drag');

    // Electron main window config & native application menu
    const mainTs = await readProjectFile('electron', 'main.ts');
    expect(mainTs).toMatch(/trafficLightPosition:\s*\{\s*x:\s*18,\s*y:\s*15\s*\}/);
    expect(mainTs).toContain('Menu.setApplicationMenu');

    // GazeCalibrator header safe zone
    const calibratorSrc = await readProjectFile('src', 'components', 'GazeCalibrator.tsx');
    expect(calibratorSrc).toContain('pl-[88px]');
    expect(calibratorSrc).toContain('app-drag');
  });

  it('2. removes Row-2 simulation-strip bar and renders guided 3-step workflow', () => {
    const { container, queryByTestId } = render(<App />);
    expect(queryByTestId('simulation-strip')).toBeNull();

    const text = container.textContent || '';
    expect(text).toContain('Write Script');
    expect(text).toContain('Map Page');
    expect(text).toContain('Record');
  });

  it('3. hides Hands-Free Gaze by default behind feature flag and exposes zero internal jargon when enabled', async () => {
    const { container, getByTestId, queryByTestId } = render(<App />);

    const assertCleanCopy = () => {
      const text = container.textContent || '';
      expect(text).not.toMatch(/face_landmarker\.task/i);
      expect(text).not.toMatch(/\bnoul\b/i);
      expect(text).not.toMatch(/GAZE XY/i);
      expect(text).not.toMatch(/Synthetic Fallback/i);
    };

    // Hidden by default
    expect(queryByTestId('mode-freestyle')).toBeNull();
    assertCleanCopy();

    // Opt-in via feature flag reveals Hands-Free Gaze cleanly
    await useStudioStore.getState().updateSettings({ experimentalGazeMode: true });
    await waitFor(() => {
      expect(getByTestId('mode-freestyle')).toBeTruthy();
    });

    fireEvent.click(getByTestId('mode-freestyle'));
    await waitFor(() => {
      expect(getByTestId('gaze-toggle')).toBeTruthy();
    });
    assertCleanCopy();
  });

  it('4. renders docked Teleprompter in its own non-absolute layout row above the webview stage well', () => {
    const { container, getByTestId } = render(<App />);
    const teleprompter = getByTestId('teleprompter');

    // Walk up to the direct row wrapper inside the right column
    let node: HTMLElement | null = teleprompter;
    while (node && node.parentElement && node !== container) {
      expect(node.className).not.toContain('absolute');
      if (node.parentElement.querySelector('[data-testid="stage-overlay"]')) {
        break;
      }
      node = node.parentElement;
    }

    const webview = container.querySelector('webview');
    expect(webview).not.toBeNull();
    const pos = teleprompter.compareDocumentPosition(webview!);
    expect(pos & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('5. starts empty TimelineEditor collapsed (h-9) in Edit mode and auto-expands on + Add Zoom', () => {
    const { getByTestId } = render(<App />);
    fireEvent.click(getByTestId('tab-view-edit'));
    const timeline = getByTestId('timeline-editor');
    expect(timeline.className).toContain('h-9');

    fireEvent.click(getByTestId('btn-add-zoom'));
    expect(getByTestId('timeline-editor').className).toContain('h-[136px]');
  });

  it('6. mounts and wires every required data-testid for verify-milestones.mjs', async () => {
    const { getByTestId, queryAllByTestId } = render(<App />);

    // Core Scripted controls (Hands-Free Gaze hidden until opted-in via feature flag)
    expect(getByTestId('script-editor')).toBeTruthy();
    expect(getByTestId('btn-test-glide')).toBeTruthy();
    expect(getByTestId('stage-cursor')).toBeTruthy();
    expect(getByTestId('btn-record')).toBeTruthy();
    expect(getByTestId('btn-readiness')).toBeTruthy();
    expect(getByTestId('tab-view-record')).toBeTruthy();
    expect(getByTestId('tab-view-edit')).toBeTruthy();
    expect(getByTestId('preflight-bar')).toBeTruthy();
    expect(getByTestId('stage-overlay')).toBeTruthy();

    // Switch to Edit mode -> timeline-editor & export button appear
    fireEvent.click(getByTestId('tab-view-edit'));
    expect(getByTestId('edit-export-view')).toBeTruthy();
    expect(getByTestId('btn-edit-export-mp4')).toBeTruthy();
    expect(getByTestId('timeline-editor')).toBeTruthy();
    fireEvent.click(getByTestId('tab-view-record'));

    const mapBtn = getByTestId('btn-map-actions');
    expect(mapBtn.textContent).toContain('Map Actions');

    const teleprompter = getByTestId('teleprompter');
    expect(teleprompter.textContent).toMatch(/\d+\/\d+\s+beats/);

    // Map Actions -> cue-verified-badge appears
    fireEvent.click(mapBtn);
    await waitFor(() => {
      expect(queryAllByTestId('cue-verified-badge').length).toBeGreaterThanOrEqual(4);
    });

    // Simulate utterance -> last-decision-badge appears
    fireEvent.change(getByTestId('input-sim-utterance'), {
      target: { value: "let's look at our growth numbers and charts" },
    });
    fireEvent.click(getByTestId('btn-sim-send'));
    await waitFor(() => {
      expect(getByTestId('last-decision-badge').textContent?.toUpperCase()).toContain('FIRED');
    });

    // Enable experimental gaze feature flag -> switch to Hands-Free Gaze -> gaze spotlight & candidate items appear
    await useStudioStore.getState().updateSettings({ experimentalGazeMode: true });
    await waitFor(() => {
      expect(getByTestId('mode-freestyle')).toBeTruthy();
    });
    fireEvent.click(getByTestId('mode-freestyle'));
    await waitFor(() => {
      expect(getByTestId('gaze-spotlight-svg')).toBeTruthy();
      expect(queryAllByTestId('gaze-candidate-item').length).toBeGreaterThan(0);
    });

    // Return to Scripted Mode -> gaze spotlight disappears
    fireEvent.click(getByTestId('mode-scripted'));
    await waitFor(() => {
      expect(queryAllByTestId('gaze-spotlight-svg').length).toBe(0);
    });
  });

  it('7. supports deleting zoom keyframes via inline ×, right-click, Delete/Backspace, and Clear', () => {
    const { getByTestId, queryAllByTitle, queryByTestId } = render(<App />);
    fireEvent.click(getByTestId('tab-view-edit'));

    // Add 3 zoom keyframes
    fireEvent.click(getByTestId('btn-add-zoom'));
    fireEvent.click(getByTestId('btn-add-zoom'));
    fireEvent.click(getByTestId('btn-add-zoom'));
    expect(useStudioStore.getState().zoomKeyframes.length).toBe(3);

    // 1. Delete via header Delete button
    fireEvent.click(getByTestId('btn-delete-zoom'));
    expect(useStudioStore.getState().zoomKeyframes.length).toBe(2);

    // 2. Delete via Delete key on selected keyframe
    const remainingId = useStudioStore.getState().zoomKeyframes[0].id;
    act(() => {
      useStudioStore.setState({ selectedKeyframeId: remainingId });
    });
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(useStudioStore.getState().zoomKeyframes.length).toBe(1);

    // 3. Delete via Clear button
    fireEvent.click(getByTestId('btn-clear-zooms'));
    expect(useStudioStore.getState().zoomKeyframes.length).toBe(0);
    expect(queryByTestId('btn-clear-zooms')).toBeNull();

    // 4. Delete via inline × button
    fireEvent.click(getByTestId('btn-add-zoom'));
    expect(useStudioStore.getState().zoomKeyframes.length).toBe(1);
    const xBtn = queryAllByTitle('Delete zoom keyframe')[0];
    expect(xBtn).toBeTruthy();
    fireEvent.click(xBtn);
    expect(useStudioStore.getState().zoomKeyframes.length).toBe(0);

    // 5. Delete via right-click context menu
    fireEvent.click(getByTestId('btn-add-zoom'));
    const block = getByTestId('timeline-editor').querySelector('[data-kf-handle="block"]');
    expect(block).toBeTruthy();
    fireEvent.contextMenu(block!);
    expect(useStudioStore.getState().zoomKeyframes.length).toBe(0);
  });
});
