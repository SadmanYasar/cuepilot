import type {
  RemotionBundleOptions,
  TimelineEvent,
  WordTimestamp,
  ZoomKeyframe,
} from '../types/schema';
import { getOutputDimensionsForPreset } from './target-driver';

export interface RemotionBundleFile {
  path: string;
  content: string;
}

export interface RemotionPropsPayload {
  projectName: string;
  fps: 60 | 30;
  width: number;
  height: number;
  durationInFrames: number;
  durationMs: number;
  options: RemotionBundleOptions;
  media: {
    appVideo: string;
    voiceover?: string;
    webcam?: string;
  };
  events: TimelineEvent[];
  zoomKeyframes: ZoomKeyframe[];
  words: WordTimestamp[];
}

/**
 * Generates a self-contained, runnable Remotion project bundle so users can open
 * CuePilot recordings directly in `npx remotion studio` and customize motion,
 * captions, device bezels, and webcam PiP layouts.
 */
export function buildRemotionProjectBundle(params: {
  durationMs: number;
  events: TimelineEvent[];
  zoomKeyframes: ZoomKeyframe[];
  words?: WordTimestamp[];
  media?: {
    appVideo?: string;
    voiceover?: string;
    webcam?: string;
  };
  options: RemotionBundleOptions;
}): { props: RemotionPropsPayload; files: RemotionBundleFile[] } {
  const { width, height } = getOutputDimensionsForPreset(params.options.aspectPreset);
  const fps = params.options.fps;
  const durationMs = Math.max(1000, params.durationMs);
  const durationInFrames = Math.max(1, Math.round((durationMs / 1000) * fps));
  const projectName = params.options.projectName || 'cuepilot-remotion-demo';

  const props: RemotionPropsPayload = {
    projectName,
    fps,
    width,
    height,
    durationInFrames,
    durationMs,
    options: params.options,
    media: {
      appVideo: params.media?.appVideo || 'app-video.mp4',
      ...(params.media?.voiceover ? { voiceover: params.media.voiceover } : {}),
      ...(params.media?.webcam ? { webcam: params.media.webcam } : {}),
    },
    events: params.events,
    zoomKeyframes: params.zoomKeyframes,
    words: params.words ?? [],
  };

  const packageJson = JSON.stringify(
    {
      name: projectName,
      version: '1.0.0',
      private: true,
      scripts: {
        start: 'remotion studio',
        build: 'remotion render CuePilotDemo out/demo.mp4',
      },
      dependencies: {
        react: '^18.3.1',
        'react-dom': '^18.3.1',
        remotion: '^4.0.0',
        '@remotion/cli': '^4.0.0',
      },
      devDependencies: {
        '@types/react': '^18.3.18',
        typescript: '^5.7.3',
      },
    },
    null,
    2,
  );

  const tsconfigJson = JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'bundler',
        jsx: 'react-jsx',
        strict: true,
        resolveJsonModule: true,
        esModuleInterop: true,
        skipLibCheck: true,
      },
      include: ['src/**/*', 'props.json'],
    },
    null,
    2,
  );

  const remotionConfig = `import { Config } from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
Config.setOverwriteOutput(true);
`;

  const rootTsx = `import React from 'react';
import { Composition } from 'remotion';
import propsData from '../props.json';
import { CuePilotComposition, type CuePilotCompositionProps } from './CuePilotComposition';

const typedProps = propsData as unknown as CuePilotCompositionProps;

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="CuePilotDemo"
      component={CuePilotComposition}
      durationInFrames={typedProps.durationInFrames}
      fps={typedProps.fps}
      width={typedProps.width}
      height={typedProps.height}
      defaultProps={typedProps}
    />
  );
};
`;

  const indexTs = `import { registerRoot } from 'remotion';
import { RemotionRoot } from './Root';

registerRoot(RemotionRoot);
`;

  const compositionTsx = `import React from 'react';
import {
  AbsoluteFill,
  Audio,
  OffthreadVideo,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';

export interface CuePilotCompositionProps {
  fps: number;
  width: number;
  height: number;
  durationInFrames: number;
  options: {
    aspectPreset: '16:9' | '9:16' | '1:1';
    springPreset: 'mellow' | 'smooth' | 'snappy';
    cursorStyle: 'macos' | 'dot' | 'spotlight' | 'hidden';
    showClickRipples: boolean;
    showCaptions: boolean;
    deviceFrame?: 'none' | 'browser' | 'phone' | 'macos';
    webcamPip?: {
      enabled: boolean;
      shape: 'circle' | 'rounded' | 'split';
      corner: 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';
      sizeRatio: number;
    };
  };
  media: {
    appVideo: string;
    voiceover?: string;
    webcam?: string;
  };
  events: Array<{
    timestampMs: number;
    type: 'cursor_move' | 'click' | 'zoom_in' | 'zoom_out';
    x: number;
    y: number;
    zoomLevel?: number;
  }>;
  zoomKeyframes: Array<{
    id: string;
    startMs: number;
    endMs: number;
    targetX: number;
    targetY: number;
    zoomLevel: number;
  }>;
  words: Array<{
    word: string;
    startMs: number;
    endMs: number;
  }>;
}

const SPRING_CFG = {
  mellow: { damping: 24, stiffness: 120, mass: 1 },
  smooth: { damping: 20, stiffness: 180, mass: 0.9 },
  snappy: { damping: 18, stiffness: 280, mass: 0.8 },
};

export const CuePilotComposition: React.FC<CuePilotCompositionProps> = ({
  options,
  media,
  events,
  zoomKeyframes,
  words,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const timeMs = (frame / fps) * 1000;
  const springConfig = SPRING_CFG[options.springPreset] ?? SPRING_CFG.smooth;

  // Evaluate active zoom keyframe with spring easing
  let scale = 1;
  let focusX = 960;
  let focusY = 540;
  for (const kf of zoomKeyframes) {
    if (timeMs >= kf.startMs - 250 && timeMs <= kf.endMs + 400) {
      const enterProgress = spring({
        frame: Math.max(0, frame - Math.round((kf.startMs / 1000) * fps)),
        fps,
        config: springConfig,
      });
      const exitFrames = Math.max(0, frame - Math.round((kf.endMs / 1000) * fps));
      const exitProgress =
        timeMs > kf.endMs ? interpolate(exitFrames, [0, Math.round(fps * 0.35)], [1, 0], { extrapolateRight: 'clamp' }) : 1;
      const weight = Math.max(0, Math.min(1, enterProgress * exitProgress));
      const candidateScale = 1 + (kf.zoomLevel - 1) * weight;
      if (candidateScale > scale) {
        scale = candidateScale;
        focusX = 960 + (kf.targetX - 960) * weight;
        focusY = 540 + (kf.targetY - 540) * weight;
      }
    }
  }

  // Latest cursor position
  let cursorX = 960;
  let cursorY = 540;
  for (const ev of events) {
    if (ev.timestampMs <= timeMs) {
      cursorX = ev.x;
      cursorY = ev.y;
    } else {
      break;
    }
  }

  const activeRipples = options.showClickRipples
    ? events.filter((ev) => ev.type === 'click' && timeMs >= ev.timestampMs && timeMs - ev.timestampMs <= 550)
    : [];

  const activeCaptionWindow = options.showCaptions
    ? words.filter((w) => w.endMs >= timeMs - 1400 && w.startMs <= timeMs + 1400).slice(-7)
    : [];

  const isPhone = options.deviceFrame === 'phone';
  const pip = options.webcamPip;
  const pipSize = Math.round(width * (pip?.sizeRatio ?? 0.18));
  const pipStyle: React.CSSProperties = {
    position: 'absolute',
    width: pipSize,
    height: pipSize,
    borderRadius: pip?.shape === 'circle' ? '9999px' : '20px',
    overflow: 'hidden',
    boxShadow: '0 20px 50px rgba(0,0,0,0.55)',
    border: '2px solid rgba(255,255,255,0.22)',
    ...(pip?.corner === 'top-left' ? { top: 40, left: 40 } : {}),
    ...(pip?.corner === 'top-right' ? { top: 40, right: 40 } : {}),
    ...(pip?.corner === 'bottom-left' ? { bottom: 40, left: 40 } : {}),
    ...(!pip?.corner || pip.corner === 'bottom-right' ? { bottom: 40, right: 40 } : {}),
  };

  return (
    <AbsoluteFill
      style={{
        background: 'radial-gradient(circle at 30% 20%, #1e1b4b 0%, #09090b 65%)',
        justifyContent: 'center',
        alignItems: 'center',
      }}
    >
      {/* Framed app recording with spring camera zoom */}
      <div
        style={{
          width: isPhone ? Math.round(height * 0.44) : '100%',
          height: isPhone ? Math.round(height * 0.9) : '100%',
          borderRadius: isPhone ? 44 : options.deviceFrame === 'macos' ? 18 : 0,
          overflow: 'hidden',
          position: 'relative',
          boxShadow: isPhone || options.deviceFrame === 'macos' ? '0 32px 90px rgba(0,0,0,0.75)' : undefined,
          border: isPhone ? '8px solid #18181b' : undefined,
        }}
      >
        <div
          style={{
            width: '100%',
            height: '100%',
            transformOrigin: \`\${(focusX / 1920) * 100}% \${(focusY / 1080) * 100}%\`,
            transform: \`scale(\${scale})\`,
          }}
        >
          <OffthreadVideo
            src={staticFile(media.appVideo)}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />

          {/* Click ripples */}
          {activeRipples.map((r, i) => {
            const p = (timeMs - r.timestampMs) / 550;
            return (
              <div
                key={\`\${r.timestampMs}-\${i}\`}
                style={{
                  position: 'absolute',
                  left: \`\${(r.x / 1920) * 100}%\`,
                  top: \`\${(r.y / 1080) * 100}%\`,
                  width: 48,
                  height: 48,
                  borderRadius: '9999px',
                  border: '3px solid #34d399',
                  transform: \`translate(-50%, -50%) scale(\${0.3 + p * 1.9})\`,
                  opacity: 1 - p,
                }}
              />
            );
          })}

          {/* Vector / Touch Cursor */}
          {options.cursorStyle !== 'hidden' && (
            <div
              style={{
                position: 'absolute',
                left: \`\${(cursorX / 1920) * 100}%\`,
                top: \`\${(cursorY / 1080) * 100}%\`,
                width: options.cursorStyle === 'dot' ? 28 : 24,
                height: options.cursorStyle === 'dot' ? 28 : 24,
                borderRadius: options.cursorStyle === 'dot' ? '9999px' : 0,
                background: options.cursorStyle === 'dot' ? 'rgba(255,255,255,0.88)' : 'transparent',
                boxShadow: options.cursorStyle === 'dot' ? '0 4px 16px rgba(0,0,0,0.4)' : undefined,
                transform: 'translate(-50%, -50%)',
                pointerEvents: 'none',
              }}
            />
          )}
        </div>
      </div>

      {/* Synchronized Webcam PiP */}
      {pip?.enabled && media.webcam && (
        <div style={pipStyle}>
          <OffthreadVideo
            src={staticFile(media.webcam)}
            style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)' }}
          />
        </div>
      )}

      {/* Optional Word-Synced Captions */}
      {activeCaptionWindow.length > 0 && (
        <div
          style={{
            position: 'absolute',
            bottom: 56,
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '10px 22px',
            borderRadius: 14,
            backgroundColor: 'rgba(9,9,11,0.82)',
            border: '1px solid rgba(255,255,255,0.14)',
            color: '#f4f4f5',
            fontSize: Math.round(height * 0.03),
            fontWeight: 600,
            fontFamily: '-apple-system, BlinkMacSystemFont, Inter, sans-serif',
            display: 'flex',
            gap: 8,
          }}
        >
          {activeCaptionWindow.map((w, i) => {
            const active = timeMs >= w.startMs && timeMs <= w.endMs;
            return (
              <span key={\`\${w.startMs}-\${i}\`} style={{ color: active ? '#818cf8' : '#e4e4e7' }}>
                {w.word}
              </span>
            );
          })}
        </div>
      )}

      {/* Master voiceover audio */}
      {media.voiceover && <Audio src={staticFile(media.voiceover)} />}
    </AbsoluteFill>
  );
};
`;

  const readmeMd = `# ${projectName}

Exported from **CuePilot** — ready to open in Remotion Studio.

## Run

\`\`\`bash
# Copy your exported media files into public/ (if not already present):
#   public/${props.media.appVideo}
${props.media.voiceover ? `#   public/${props.media.voiceover}\n` : ''}${props.media.webcam ? `#   public/${props.media.webcam}\n` : ''}
npm install
npx remotion studio
\`\`\`

## Render Final MP4

\`\`\`bash
npm run build
\`\`\`
`;

  const files: RemotionBundleFile[] = [
    { path: 'package.json', content: packageJson },
    { path: 'tsconfig.json', content: tsconfigJson },
    { path: 'remotion.config.ts', content: remotionConfig },
    { path: 'props.json', content: JSON.stringify(props, null, 2) },
    { path: 'src/index.ts', content: indexTs },
    { path: 'src/Root.tsx', content: rootTsx },
    { path: 'src/CuePilotComposition.tsx', content: compositionTsx },
    { path: 'README.md', content: readmeMd },
  ];

  return { props, files };
}
