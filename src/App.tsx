import React, { useEffect, useState } from 'react';
import type { ScriptSegment } from './types/schema';
import { useStudioStore } from './store/studio-store';
import { StudioLayout } from './components/StudioLayout';
import { Teleprompter } from './components/Teleprompter';
import { GazeCalibrator } from './components/GazeCalibrator';
import { ExportModal } from './components/ExportModal';
import { SettingsModal } from './components/SettingsModal';

interface DetachedTeleprompterState {
  segments: ScriptSegment[];
  activeCueId: string | null;
  completedCueIds: string[];
  isRecording: boolean;
  scrollSpeed: number;
  micRms: number;
  spokenWordIndex?: number;
}

function DetachedTeleprompterWindow() {
  const [state, setState] = useState<DetachedTeleprompterState>({
    segments: [],
    activeCueId: null,
    completedCueIds: [],
    isRecording: false,
    scrollSpeed: 1.0,
    micRms: 0,
    spokenWordIndex: -1,
  });
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';

    const off = window.cuepilot?.onTeleprompterState?.((incoming) => {
      if (incoming && Array.isArray(incoming.segments)) {
        setState(incoming);
      }
    });
    return () => {
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
      off?.();
    };
  }, []);

  return (
    <div className="w-screen h-screen p-2 bg-transparent flex items-stretch">
      <Teleprompter
        detached
        segments={state.segments}
        activeCueId={state.activeCueId}
        completedCueIds={state.completedCueIds}
        isRecording={state.isRecording}
        scrollSpeed={state.scrollSpeed}
        micRms={state.micRms}
        spokenWordIndex={state.spokenWordIndex ?? -1}
        paused={paused}
        onSpeedChange={(speed) => setState((prev) => ({ ...prev, scrollSpeed: speed }))}
        onFireNext={() => window.cuepilot?.sendTeleprompterCommand?.('fire_next')}
        onSkip={() => window.cuepilot?.sendTeleprompterCommand?.('skip')}
        onTogglePause={() => {
          setPaused((p) => !p);
          window.cuepilot?.sendTeleprompterCommand?.('toggle_pause');
        }}
        onToggleDetach={() => window.cuepilot?.toggleDetachedTeleprompter?.(false)}
      />
    </div>
  );
}

export default function App() {
  const isTeleprompterHash = window.location.hash === '#teleprompter';

  const hydrateSettingsFromMain = useStudioStore((s) => s.hydrateSettingsFromMain);
  const setPrepProgress = useStudioStore((s) => s.setPrepProgress);
  const setCursorFrame = useStudioStore((s) => s.setCursorFrame);
  const executeNextCue = useStudioStore((s) => s.executeNextCue);
  const skipActiveCue = useStudioStore((s) => s.skipActiveCue);
  const toggleTeleprompterPaused = useStudioStore((s) => s.toggleTeleprompterPaused);
  const setTeleprompterDetached = useStudioStore((s) => s.setTeleprompterDetached);

  useEffect(() => {
    if (isTeleprompterHash) return;

    void hydrateSettingsFromMain();

    const offPrep = window.cuepilot?.onPrepProgress?.((data) => {
      setPrepProgress(data);
    });
    const offCursor = window.cuepilot?.onCursorFrame?.((frame) => {
      setCursorFrame(frame);
    });
    const offCmd = window.cuepilot?.onTeleprompterCommand?.((cmd) => {
      if (cmd === 'fire_next') {
        void executeNextCue();
      } else if (cmd === 'skip') {
        skipActiveCue();
      } else if (cmd === 'toggle_pause') {
        toggleTeleprompterPaused();
      } else if (cmd === 'dock') {
        setTeleprompterDetached(false);
      }
    });

    return () => {
      offPrep?.();
      offCursor?.();
      offCmd?.();
    };
  }, [
    isTeleprompterHash,
    hydrateSettingsFromMain,
    setPrepProgress,
    setCursorFrame,
    executeNextCue,
    skipActiveCue,
    toggleTeleprompterPaused,
    setTeleprompterDetached,
  ]);

  if (isTeleprompterHash) {
    return <DetachedTeleprompterWindow />;
  }

  return (
    <>
      <StudioLayout />
      <GazeCalibrator />
      <ExportModal />
      <SettingsModal />
    </>
  );
}
