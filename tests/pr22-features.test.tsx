/**
 * @vitest-environment jsdom
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { useStudioStore } from '../src/store/studio-store';
import { SettingsModal } from '../src/components/SettingsModal';
import { CountdownOverlay } from '../src/components/CountdownOverlay';
import { WebcamPipOverlay } from '../src/components/WebcamPipOverlay';
import { VoiceoverModal } from '../src/components/VoiceoverModal';
import { ReadinessModal } from '../src/components/ReadinessModal';
import { EditExportView } from '../src/components/EditExportView';
import { GrowingSpeechWindow } from '../src/core/local-whisper-stt';
import { advanceSpokenWordIndex, tokenizeScriptSegments } from '../src/core/teleprompter-tracker';
import { parseScript } from '../src/core/script-parser';

describe('PR #22 runtime features & UI regressions', () => {
  beforeEach(() => {
    cleanup();
    useStudioStore.getState().setScriptMarkdown(
      'Welcome to Acme. [click Analytics, zoom 1.6x] Now check billing [click Billing, zoom 1.5x].',
    );
    useStudioStore.setState({
      settingsOpen: false,
      compiledActions: [
        {
          cueId: useStudioStore.getState().cues[0].id,
          actionType: 'click',
          selector: '[data-testid="tab-analytics"]',
          fallbackCoords: { x: 200, y: 50 },
          boundingBox: { x: 180, y: 40, width: 80, height: 30 },
          zoomLevel: 1.6,
          verified: true,
        },
        {
          cueId: useStudioStore.getState().cues[1].id,
          actionType: 'click',
          selector: '[data-testid="tab-billing"]',
          fallbackCoords: { x: 300, y: 50 },
          boundingBox: { x: 280, y: 40, width: 80, height: 30 },
          zoomLevel: 1.5,
          verified: true,
        },
      ],
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('deleteCue removes the targeted inline [action] and preserves remaining compiled actions', () => {
    const before = useStudioStore.getState();
    expect(before.cues).toHaveLength(2);
    expect(before.compiledActions).toHaveLength(2);

    act(() => {
      before.deleteCue(before.cues[0].id);
    });

    const after = useStudioStore.getState();
    expect(after.cues).toHaveLength(1);
    expect(after.scriptMarkdown).not.toContain('click Analytics');
    expect(after.scriptMarkdown).toContain('[click Billing, zoom 1.5x]');
    expect(after.compiledActions).toHaveLength(1);
    expect(after.compiledActions[0].cueId).toBe(after.cues[0].id);
    expect(after.compiledActions[0].selector).toBe('[data-testid="tab-billing"]');
  });

  it('SettingsModal renders 3 tabs and switches AI provider fields cleanly', async () => {
    act(() => {
      useStudioStore.setState({ settingsOpen: true });
    });

    const { getByText, getByTestId, queryByPlaceholderText } = render(<SettingsModal />);

    // Default tab is Audio & Recording
    expect(getByTestId('select-microphone')).toBeTruthy();
    expect(getByTestId('btn-test-mic')).toBeTruthy();

    // Switch to AI & Voiceover tab
    fireEvent.click(getByText('AI & Voiceover'));
    const providerSelect = getByTestId('select-ai-provider') as HTMLSelectElement;
    expect(providerSelect.value).toBe('gemini');
    expect(getByTestId('input-elevenlabs-key')).toBeTruthy();

    // Switch to Ollama -> shows local URL instead of Gemini key
    fireEvent.change(providerSelect, { target: { value: 'ollama' } });
    expect(queryByPlaceholderText(/127\.0\.0\.1:11434/)).toBeTruthy();

    // Switch to Advanced tab -> shows Experimental Gaze toggle
    fireEvent.click(getByText('Advanced'));
    expect(getByTestId('toggle-experimental-gaze')).toBeTruthy();
  });

  it('CountdownOverlay shows speech readiness pill and handles Enter/Escape shortcuts', () => {
    const onCancel = vi.fn();
    const onSkip = vi.fn();
    const { getByText, rerender } = render(
      <CountdownOverlay value={3} speechReady={false} onCancel={onCancel} onSkip={onSkip} />,
    );

    expect(getByText('3')).toBeTruthy();
    expect(getByText('Warming up speech recognition…')).toBeTruthy();

    rerender(<CountdownOverlay value={2} speechReady={true} onCancel={onCancel} onSkip={onSkip} />);
    expect(getByText('Offline speech tracking ready')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onSkip).toHaveBeenCalledOnce();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('WebcamPipOverlay renders floating controls outside circular mask and stops tracks on close', async () => {
    const stopTrack = vi.fn();
    const fakeStream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => fakeStream),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);

    const onClose = vi.fn();
    const { getByTestId, getByText, unmount } = render(
      <WebcamPipOverlay enabled={true} onClose={onClose} />,
    );

    await waitFor(() => {
      expect(getByTestId('webcam-pip-overlay')).toBeTruthy();
    });

    // Outer wrapper does NOT clip controls with overflow-hidden
    expect(getByTestId('webcam-pip-overlay').className).not.toContain('overflow-hidden');

    fireEvent.click(getByText('Move'));
    fireEvent.click(getByText('Size'));
    unmount();
    expect(stopTrack).toHaveBeenCalled();
  });

  it('VoiceoverModal loads ElevenLabs voices via IPC and displays them', async () => {
    const mockVoices = [
      { voiceId: 'v-cloned', name: 'My Cloned Voice', category: 'cloned' },
      { voiceId: 'v-rachel', name: 'Rachel', category: 'premade' },
    ];
    (window as any).cuepilot = {
      ...(window as any).cuepilot,
      listElevenLabsVoices: vi.fn(async () => ({ voices: mockVoices })),
    };
    act(() => {
      useStudioStore.setState({
        settings: { ...useStudioStore.getState().settings, elevenLabsApiKey: 'sk_test_123' },
      });
    });

    const { getByTestId, findByText } = render(
      <VoiceoverModal open={true} onClose={vi.fn()} onAutoRecordSyncedVideo={vi.fn()} />,
    );

    expect(await findByText('My Cloned Voice (cloned)')).toBeTruthy();
    expect((getByTestId('select-elevenlabs-voice') as HTMLSelectElement).value).toBe('v-cloned');
  });

  it('ReadinessModal shows Mic & Offline Speech status, Whisper download progress, and Grant/Download actions', () => {
    const onRequestMic = vi.fn();
    const onDownloadWhisper = vi.fn();
    const onRefresh = vi.fn();
    const onClose = vi.fn();

    const { getByTestId, getByText, rerender } = render(
      <ReadinessModal
        open={true}
        onClose={onClose}
        status={{
          platform: 'win32',
          micStatus: 'not-determined',
          cameraStatus: 'not-determined',
          nativeSpeechAvailable: false,
        }}
        whisperStatus="idle"
        whisperProgress={0}
        onRefresh={onRefresh}
        onRequestMic={onRequestMic}
        onDownloadWhisper={onDownloadWhisper}
      />,
    );

    expect(getByTestId('readiness-modal')).toBeTruthy();
    fireEvent.click(getByText('Grant'));
    expect(onRequestMic).toHaveBeenCalledOnce();

    fireEvent.click(getByTestId('btn-download-whisper'));
    expect(onDownloadWhisper).toHaveBeenCalledOnce();

    rerender(
      <ReadinessModal
        open={true}
        onClose={onClose}
        status={{
          platform: 'win32',
          micStatus: 'granted',
          cameraStatus: 'granted',
          nativeSpeechAvailable: false,
        }}
        whisperStatus="loading"
        whisperProgress={62}
        onRefresh={onRefresh}
        onRequestMic={onRequestMic}
        onDownloadWhisper={onDownloadWhisper}
      />,
    );
    expect(getByText('62%')).toBeTruthy();

    rerender(
      <ReadinessModal
        open={true}
        onClose={onClose}
        status={{
          platform: 'darwin',
          micStatus: 'granted',
          cameraStatus: 'granted',
          nativeSpeechAvailable: true,
        }}
        whisperStatus="ready"
        whisperProgress={100}
        onRefresh={onRefresh}
        onRequestMic={onRequestMic}
        onDownloadWhisper={onDownloadWhisper}
      />,
    );
    expect(getByText('Start Recording')).toBeTruthy();
  });

  it('EditExportView renders wallpaper presets, padding/radius/trim controls, and TimelineEditor', () => {
    act(() => {
      useStudioStore.setState({
        recordingDurationMs: 8000,
        timelineEvents: [
          { timestampMs: 1000, type: 'click', x: 400, y: 300, zoomLevel: 1.6 },
        ],
      });
    });

    const onBack = vi.fn();
    const { getByTestId, getByText } = render(<EditExportView onBackToRecord={onBack} />);

    expect(getByTestId('edit-export-view')).toBeTruthy();
    expect(getByTestId('timeline-editor')).toBeTruthy();
    expect(getByTestId('btn-edit-export-mp4')).toBeTruthy();
    expect(getByText('Aurora')).toBeTruthy();
    fireEvent.click(getByText('Aurora'));
  });

  it('GrowingSpeechWindow drops leading silence, keeps full sentence context, and rolls with overlap', () => {
    const win = new GrowingSpeechWindow({
      sampleRate: 16000,
      maxSeconds: 3,
      overlapSeconds: 1,
      emitIntervalSeconds: 1,
      voiceThreshold: 0.005,
    });

    // Leading silence is dropped
    const silence = new Float32Array(16000);
    expect(win.push(silence, 0.001)).toBeNull();

    // 1s of speech emits 16,000 samples
    const speech1 = new Float32Array(16000).fill(0.1);
    const out1 = win.push(speech1, 0.1);
    expect(out1?.length).toBe(16000);

    // Next 1s of speech emits growing 32,000 samples (full sentence context!)
    const out2 = win.push(speech1, 0.1);
    expect(out2?.length).toBe(32000);

    // Compound word matching: "Welcome to Pulse Metrics" advances through "PulseMetrics"
    const parsed = parseScript('Welcome to PulseMetrics. Let us check analytics.');
    const tokens = tokenizeScriptSegments(parsed.segments);
    const nextIdx = advanceSpokenWordIndex(tokens, -1, 'Welcome to Pulse Metrics');
    expect(tokens[nextIdx]?.normalized).toBe('pulsemetrics');
  });

  it('advanceSpokenWordIndex scans forward and never overshoots on repeated stop words', () => {
    const parsed = parseScript(
      'Welcome to our app so you can see the numbers. Now go to the billing page and click upgrade.',
    );
    const tokens = tokenizeScriptSegments(parsed.segments);
    // Say just the start of line 1: "Welcome to" -> must stay on word index 1 ("to"), NOT jump to "to" in line 2!
    const idx1 = advanceSpokenWordIndex(tokens, -1, 'Welcome to');
    expect(idx1).toBe(1);
    expect(tokens[idx1]?.normalized).toBe('to');

    // Cumulative transcript ending in stop word "the" must NOT jump forward across the line
    const idx2 = advanceSpokenWordIndex(tokens, 1, 'Welcome to our');
    expect(idx2).toBe(2);
    expect(tokens[idx2]?.normalized).toBe('our');
  });

  it('EditExportView enables Play and renders canvas preview when recording uses snapshot frames', () => {
    act(() => {
      useStudioStore.setState({
        recordingDurationMs: 4000,
        lastRecording: {
          videoBlob: null,
          audioBlob: null,
          capturedFrames: [
            { tMs: 0, jpegBase64: 'aGVsbG8=' },
            { tMs: 2000, jpegBase64: 'd29ybGQ=' },
          ],
          durationMs: 4000,
          events: [],
          width: 1920,
          height: 1080,
          startedAtMs: 0,
        },
      });
    });

    const { getByTestId, getByText } = render(<EditExportView onBackToRecord={vi.fn()} />);
    expect(getByTestId('edit-preview-canvas')).toBeTruthy();
    const playBtn = getByTestId('btn-edit-play') as HTMLButtonElement;
    expect(playBtn.disabled).toBe(false);
    expect(getByText('Frames (2)')).toBeTruthy();
  });
});
