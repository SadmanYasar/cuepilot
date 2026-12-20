import { describe, expect, it, vi } from 'vitest';
import {
  compileScriptCues,
  matchElementSemantically,
  type CatalogElement,
} from '../src/core/prep-engine';
import { DEFAULT_SAMPLE_SCRIPT, parseScript } from '../src/core/script-parser';
import type { StudioSettings } from '../src/types/schema';

const BASE_SETTINGS: StudioSettings = {
  geminiApiKey: '',
  computerUseModel: 'gemini-2.5-computer-use-preview',
  decisionsModel: 'gemini-2.5-flash',
  cdpPort: 9222,
  confidenceThreshold: 0.9,
  simulationMode: true,
  autoResetAfterPrep: true,
  showGazeHud: true,
};

const OVERVIEW_CATALOG: CatalogElement[] = [
  {
    selector: '[data-testid="tab-overview"]',
    tag: 'button',
    label: 'Overview',
    ariaLabel: 'Overview tab',
    placeholder: '',
    role: 'tab',
    testId: 'tab-overview',
    boundingBox: { x: 40, y: 120, width: 180, height: 44 },
  },
  {
    selector: '[data-testid="tab-analytics"]',
    tag: 'button',
    label: 'Analytics',
    ariaLabel: 'Analytics metrics tab',
    placeholder: '',
    role: 'tab',
    testId: 'tab-analytics',
    boundingBox: { x: 40, y: 176, width: 180, height: 44 },
  },
  {
    selector: '[data-testid="tab-billing"]',
    tag: 'button',
    label: 'Billing',
    ariaLabel: 'Billing and invoices tab',
    placeholder: '',
    role: 'tab',
    testId: 'tab-billing',
    boundingBox: { x: 40, y: 232, width: 180, height: 44 },
  },
  {
    selector: '[data-testid="card-mrr-growth"]',
    tag: 'div',
    label: 'MRR Growth $142,800 +28%',
    ariaLabel: 'MRR growth card',
    placeholder: '',
    role: 'region',
    testId: 'card-mrr-growth',
    boundingBox: { x: 300, y: 200, width: 420, height: 220 },
  },
];

const ANALYTICS_CATALOG: CatalogElement[] = [
  ...OVERVIEW_CATALOG,
  {
    selector: 'svg[aria-label="Segment Bars"]',
    tag: 'svg',
    label: 'Enterprise Scale Growth Starter',
    ariaLabel: 'Segment Bars',
    placeholder: '',
    role: '',
    testId: '',
    boundingBox: { x: 300, y: 360, width: 640, height: 200 },
  },
];

const BILLING_CATALOG: CatalogElement[] = [
  ...OVERVIEW_CATALOG,
  {
    selector: '[data-testid="btn-upgrade-plan"]',
    tag: 'button',
    label: 'Upgrade Plan',
    ariaLabel: 'Upgrade Plan',
    placeholder: '',
    role: 'button',
    testId: 'btn-upgrade-plan',
    boundingBox: { x: 1400, y: 300, width: 180, height: 48 },
  },
];

const MODAL_CATALOG: CatalogElement[] = [
  ...BILLING_CATALOG,
  {
    selector: '[data-testid="input-promo-code"]',
    tag: 'input',
    label: '',
    ariaLabel: 'Promo code',
    placeholder: 'Enter promo code',
    role: '',
    testId: 'input-promo-code',
    boundingBox: { x: 760, y: 520, width: 320, height: 44 },
  },
];

describe('prep-engine', () => {
  it('matches synonyms accurately in semantic matcher', () => {
    const matchMetrics = matchElementSemantically(
      {
        id: 'c1',
        anchorText: 'Look at charts',
        rawInstruction: 'click metrics tab',
        actionType: 'click',
      },
      OVERVIEW_CATALOG,
    );
    expect(matchMetrics.element?.testId).toBe('tab-analytics');

    const matchCard = matchElementSemantically(
      {
        id: 'c2',
        anchorText: 'Check recurring revenue',
        rawInstruction: 'hover MRR growth card',
        actionType: 'hover',
      },
      OVERVIEW_CATALOG,
    );
    expect(matchCard.element?.testId).toBe('card-mrr-growth');

    const matchCoupon = matchElementSemantically(
      {
        id: 'c3',
        anchorText: 'Apply coupon',
        rawInstruction: 'type "SAVE20" into coupon field',
        actionType: 'type',
        textToType: 'SAVE20',
      },
      MODAL_CATALOG,
    );
    expect(matchCoupon.element?.testId).toBe('input-promo-code');
  });

  it('compiles multi-step script cues across dynamic UI state transitions and resets page', async () => {
    let view: 'overview' | 'analytics' | 'billing' | 'modal' = 'overview';
    let currentUrl = 'http://127.0.0.1:41234/demo-saas/index.html';
    const typedValues: Record<string, string> = {};
    const scrollCalls: Array<{ x: number; y: number }> = [];

    const mockPage = {
      url: () => currentUrl,
      goto: vi.fn(async (url: string) => {
        currentUrl = url;
        view = 'overview';
      }),
      reload: vi.fn(async () => {
        view = 'overview';
      }),
      evaluate: vi.fn(async (fn: (...args: any[]) => any, arg?: any) => {
        const src = fn.toString();
        if (src.includes('scrollTo')) {
          scrollCalls.push(arg);
          return;
        }
        if (src.includes('scrollX')) {
          return { scrollX: 0, scrollY: 120 };
        }
        // DOM catalog query varies with current UI state!
        if (view === 'modal') return MODAL_CATALOG;
        if (view === 'billing') return BILLING_CATALOG;
        if (view === 'analytics') return ANALYTICS_CATALOG;
        return OVERVIEW_CATALOG;
      }),
      locator: (selector: string) => ({
        first: () => ({
          click: vi.fn(async () => {
            if (selector === '[data-testid="tab-analytics"]') view = 'analytics';
            if (selector === '[data-testid="tab-billing"]') view = 'billing';
            if (selector === '[data-testid="btn-upgrade-plan"]') view = 'modal';
          }),
          fill: vi.fn(async (value: string) => {
            typedValues[selector] = value;
          }),
        }),
      }),
      mouse: { click: vi.fn(async () => {}), wheel: vi.fn(async () => {}) },
      keyboard: { type: vi.fn(async () => {}) },
    };

    const { cues } = parseScript(DEFAULT_SAMPLE_SCRIPT);
    const progressUpdates: string[] = [];

    const result = await compileScriptCues(mockPage, cues, BASE_SETTINGS, (p) => {
      progressUpdates.push(`${p.cueId}:${p.status}`);
    });

    expect(result.actions).toHaveLength(5);
    expect(result.actions.every((a) => a.verified)).toBe(true);
    expect(result.actions[0].selector).toBe('[data-testid="tab-analytics"]');
    expect(result.actions[1].selector).toBe('svg[aria-label="Segment Bars"]');
    expect(result.actions[2].selector).toBe('[data-testid="tab-billing"]');
    expect(result.actions[3].selector).toBe('[data-testid="btn-upgrade-plan"]');
    expect(result.actions[4].selector).toBe('[data-testid="input-promo-code"]');
    expect(result.actions[4].textToType).toBe('CUEPILOT50');

    // Confirmed multi-step UI state execution happened during prep
    expect(typedValues['[data-testid="input-promo-code"]']).toBe('CUEPILOT50');

    // Confirmed reset returned view back to initial overview + scroll position
    expect(result.resetComplete).toBe(true);
    expect(view).toBe('overview');
    expect(scrollCalls).toEqual([{ x: 0, y: 120 }]);
    expect(progressUpdates.length).toBeGreaterThanOrEqual(5);
  });

  it('skips reset when autoResetAfterPrep is false', async () => {
    const reload = vi.fn(async () => {});
    const mockPage = {
      url: () => 'http://127.0.0.1:41234/demo-saas/index.html',
      reload,
      evaluate: vi.fn(async (fn: () => any) => {
        if (fn.toString().includes('scrollX')) return { scrollX: 0, scrollY: 0 };
        return OVERVIEW_CATALOG;
      }),
      locator: () => ({
        first: () => ({
          click: vi.fn(async () => {}),
        }),
      }),
    };

    const { cues } = parseScript('Show analytics [click Analytics tab, zoom 1.6x].');
    const result = await compileScriptCues(mockPage, cues, {
      ...BASE_SETTINGS,
      autoResetAfterPrep: false,
    });

    expect(result.actions[0].verified).toBe(true);
    expect(result.resetComplete).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('marks unmatched cues unverified with helpful error message', async () => {
    const mockPage = {
      url: () => 'http://127.0.0.1:41234/demo-saas/index.html',
      reload: vi.fn(async () => {}),
      evaluate: vi.fn(async (fn: () => any) => {
        if (fn.toString().includes('scrollX')) return { scrollX: 0, scrollY: 0 };
        return OVERVIEW_CATALOG;
      }),
    };

    const { cues } = parseScript('Click nonexistent [click Quantum Flux Capacitor].');
    const result = await compileScriptCues(mockPage, cues, BASE_SETTINGS);

    expect(result.actions[0].verified).toBe(false);
    expect(result.actions[0].error).toMatch(/No matching interactive element/i);
  });
});
