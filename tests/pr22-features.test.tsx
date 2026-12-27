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
});
