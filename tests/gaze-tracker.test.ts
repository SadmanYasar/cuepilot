import { describe, it, expect } from 'vitest';
import {
  OneEuroFilter1D,
  OneEuroFilter2D,
  extractGazeFeatures,
  fitRidgeCalibration,
  predictGaze,
  shouldSuspendGaze,
  synthesizeFeaturesForPoint,
} from '../src/core/gaze-tracker';
import type { CalibrationSample } from '../src/types/schema';

describe('OneEuroFilter', () => {
  it('reduces high-frequency jitter while tracking smooth movement', () => {
    const filter = new OneEuroFilter1D(1.0, 0.007, 1.0);
    const raw: number[] = [];
    const smoothed: number[] = [];

    // Constant signal around 500 with +/- 20px jitter
    for (let i = 0; i < 60; i++) {
      const jitter = (i % 2 === 0 ? 1 : -1) * 20;
      const val = 500 + jitter;
      raw.push(val);
      smoothed.push(filter.filter(val, i * 33));
    }

    const variance = (arr: number[]) => {
      const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
      return arr.reduce((acc, v) => acc + (v - mean) ** 2, 0) / arr.length;
    };

    const rawVar = variance(raw.slice(10));
    const smoothVar = variance(smoothed.slice(10));
    expect(smoothVar).toBeLessThan(rawVar * 0.25);

    // 2D wrapper tracks coordinates cleanly
    const filter2d = new OneEuroFilter2D(1.0, 0.007, 1.0);
    const p1 = filter2d.filter(100, 200, 0);
    const p2 = filter2d.filter(120, 210, 33);
    expect(p1).toEqual({ x: 100, y: 200 });
    expect(p2.x).toBeGreaterThan(100);
    expect(p2.x).toBeLessThan(120);
    expect(p2.y).toBeGreaterThan(200);
    expect(p2.y).toBeLessThan(210);
  });
});

describe('extractGazeFeatures', () => {
  it('extracts normalized iris, head pose, quadratic terms, and bias from 478 landmarks', () => {
    const landmarks = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    // Left eye
    landmarks[33] = { x: 0.3, y: 0.4, z: 0 };
    landmarks[133] = { x: 0.4, y: 0.4, z: 0 };
    landmarks[159] = { x: 0.35, y: 0.38, z: 0 };
    landmarks[145] = { x: 0.35, y: 0.42, z: 0 };
    landmarks[468] = { x: 0.36, y: 0.4, z: 0 }; // lx = 0.6, ly = 0.5
    // Right eye
    landmarks[362] = { x: 0.6, y: 0.4, z: 0 };
    landmarks[263] = { x: 0.7, y: 0.4, z: 0 };
    landmarks[386] = { x: 0.65, y: 0.38, z: 0 };
    landmarks[374] = { x: 0.65, y: 0.42, z: 0 };
    landmarks[473] = { x: 0.66, y: 0.4, z: 0 }; // rx = 0.6, ry = 0.5
    // Head anchors
    landmarks[1] = { x: 0.5, y: 0.52, z: 0 };
    landmarks[10] = { x: 0.5, y: 0.25, z: 0 };
    landmarks[152] = { x: 0.5, y: 0.75, z: 0 };
    landmarks[234] = { x: 0.25, y: 0.5, z: 0 };
    landmarks[454] = { x: 0.75, y: 0.5, z: 0 };

    const features = extractGazeFeatures(landmarks);
    expect(features.length).toBe(13);
    expect(features[0]).toBeCloseTo(0.6, 4);
    expect(features[1]).toBeCloseTo(0.5, 4);
    expect(features[2]).toBeCloseTo(0.6, 4);
    expect(features[3]).toBeCloseTo(0.5, 4);
    expect(features[12]).toBe(1); // bias term
  });
});

describe('fitRidgeCalibration & predictGaze', () => {
  it('achieves meanErrorPx < 35px on noisy synthetic 9-point calibration samples', () => {
    const xs = [192, 960, 1728];
    const ys = [108, 540, 972];
    const samples: CalibrationSample[] = [];

    // Deterministic pseudo-random noise simulating small iris landmark jitter
    let seed = 42;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed / 0xffffffff - 0.5) * 2;
    };

    for (const sy of ys) {
      for (const sx of xs) {
        const base = synthesizeFeaturesForPoint(sx, sy, 1920, 1080);
        const noisy = base.map((val, idx) => (idx === 12 ? 1 : val + rand() * 0.002));
        samples.push({ screenX: sx, screenY: sy, features: noisy });
      }
    }

    const profile = fitRidgeCalibration(samples, 1e-3);
    expect(profile.weightsX.length).toBe(13);
    expect(profile.weightsY.length).toBe(13);
    expect(profile.meanErrorPx).toBeLessThan(35);

    // Predict an unseen interior point near center-right
    const testFeatures = synthesizeFeaturesForPoint(1300, 420, 1920, 1080);
    const pred = predictGaze(profile, testFeatures, 1920, 1080);
    expect(pred.x).toBeGreaterThan(1150);
    expect(pred.x).toBeLessThan(1450);
    expect(pred.y).toBeGreaterThan(300);
    expect(pred.y).toBeLessThan(540);
  });
});

describe('shouldSuspendGaze', () => {
  it('suspends gaze tracking strictly when mode is scripted and teleprompter is active', () => {
    expect(shouldSuspendGaze('scripted', true)).toBe(true);
    expect(shouldSuspendGaze('scripted', false)).toBe(false);
    expect(shouldSuspendGaze('freestyle', true)).toBe(false);
    expect(shouldSuspendGaze('freestyle', false)).toBe(false);
  });
});
