import type {
  AspectPreset,
  CompiledAction,
  CursorFrame,
  CursorStyle,
  GazeCandidate,
  TargetPlatform,
  TimelineEvent,
} from '../types/schema';

export interface TargetCapabilities {
  supportsHover: boolean;
  supportsScroll: boolean;
  supportsSwipe: boolean;
  supportsDomTree: boolean;
  defaultCursorStyle: CursorStyle;
  defaultAspectPreset: AspectPreset;
  logicalWidth: number;
  logicalHeight: number;
  driverHint: string;
}

export interface TargetDriver {
  readonly platform: TargetPlatform;
  readonly capabilities: TargetCapabilities;
  captureFrameJpeg(quality?: number, width?: number, height?: number): Promise<string>;
  getInteractiveElements(): Promise<GazeCandidate[]>;
  getElementsInRadius(x: number, y: number, radiusPx: number): Promise<GazeCandidate[]>;
  executeAction(
    action: CompiledAction,
    onFrame?: (frame: CursorFrame) => void,
  ): Promise<TimelineEvent[]>;
  resetState(): Promise<boolean>;
  dispose(): Promise<void>;
}

export const PLATFORM_CAPABILITIES: Record<TargetPlatform, TargetCapabilities> = {
  web: {
    supportsHover: true,
    supportsScroll: true,
    supportsSwipe: false,
    supportsDomTree: true,
    defaultCursorStyle: 'macos',
    defaultAspectPreset: '16:9',
    logicalWidth: 1920,
    logicalHeight: 1080,
    driverHint: 'Electron <webview> + Playwright CDP',
  },
  macos: {
    supportsHover: true,
    supportsScroll: true,
    supportsSwipe: false,
    supportsDomTree: false,
    defaultCursorStyle: 'macos',
    defaultAspectPreset: '16:9',
    logicalWidth: 1920,
    logicalHeight: 1080,
    driverHint: 'ScreenCaptureKit + macOS Accessibility (AXUIElement) + CGEvent',
  },
  android: {
    supportsHover: false,
    supportsScroll: true,
    supportsSwipe: true,
    supportsDomTree: false,
    defaultCursorStyle: 'dot',
    defaultAspectPreset: '9:16',
    logicalWidth: 1080,
    logicalHeight: 2400,
    driverHint: 'scrcpy 60fps stream + adb uiautomator dump / input',
  },
  ios: {
    supportsHover: false,
    supportsScroll: true,
    supportsSwipe: true,
    supportsDomTree: false,
    defaultCursorStyle: 'dot',
    defaultAspectPreset: '9:16',
    logicalWidth: 1179,
    logicalHeight: 2556,
    driverHint: 'iOS Simulator (xcrun simctl + idb describe-all / ui tap)',
  },
};

export interface OutputDimensions {
  width: number;
  height: number;
}

export function getOutputDimensionsForPreset(preset: AspectPreset): OutputDimensions {
  switch (preset) {
    case '9:16':
      return { width: 1080, height: 1920 };
    case '1:1':
      return { width: 1080, height: 1080 };
    case '16:9':
    default:
      return { width: 1920, height: 1080 };
  }
}

export function getRecommendedDeviceFrame(platform: TargetPlatform): 'browser' | 'macos' | 'phone' {
  if (platform === 'android' || platform === 'ios') return 'phone';
  if (platform === 'macos') return 'macos';
  return 'browser';
}

export interface WebCdpDriverAdapterDeps {
  captureFrameJpeg: (quality?: number, width?: number, height?: number) => Promise<string>;
  getElementsInRadius: (x: number, y: number, radiusPx: number) => Promise<GazeCandidate[]>;
  executeAction: (
    action: CompiledAction,
    onFrame?: (frame: CursorFrame) => void,
  ) => Promise<TimelineEvent[]>;
  resetState: () => Promise<boolean>;
  dispose?: () => Promise<void>;
}

/**
 * Wraps the existing Electron <webview> + Playwright CDP controller in the universal TargetDriver interface.
 */
export class WebCdpDriver implements TargetDriver {
  readonly platform: TargetPlatform = 'web';
  readonly capabilities: TargetCapabilities = PLATFORM_CAPABILITIES.web;
  private readonly deps: WebCdpDriverAdapterDeps;

  constructor(deps: WebCdpDriverAdapterDeps) {
    this.deps = deps;
  }

  captureFrameJpeg(quality = 75, width = 640, height = 360): Promise<string> {
    return this.deps.captureFrameJpeg(quality, width, height);
  }

  async getInteractiveElements(): Promise<GazeCandidate[]> {
    // Full-viewport sweep centered at (960, 540) with radius covering all corners
    return this.deps.getElementsInRadius(960, 540, 1200);
  }

  getElementsInRadius(x: number, y: number, radiusPx: number): Promise<GazeCandidate[]> {
    return this.deps.getElementsInRadius(x, y, radiusPx);
  }

  executeAction(
    action: CompiledAction,
    onFrame?: (frame: CursorFrame) => void,
  ): Promise<TimelineEvent[]> {
    return this.deps.executeAction(action, onFrame);
  }

  resetState(): Promise<boolean> {
    return this.deps.resetState();
  }

  async dispose(): Promise<void> {
    if (this.deps.dispose) {
      await this.deps.dispose();
    }
  }
}
