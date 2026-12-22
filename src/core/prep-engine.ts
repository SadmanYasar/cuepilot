import type {
  BoundingBox,
  CompiledAction,
  ScriptCue,
  StudioSettings,
} from '../types/schema';

export interface CatalogElement {
  selector: string;
  tag: string;
  label: string;
  ariaLabel: string;
  placeholder: string;
  role: string;
  testId: string;
  boundingBox: BoundingBox;
}

const VIEWPORT_WIDTH = 1920;
const VIEWPORT_HEIGHT = 1080;

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'to',
  'into',
  'on',
  'at',
  'in',
  'of',
  'for',
  'with',
  'and',
  'or',
  'click',
  'hover',
  'scroll',
  'type',
  'enter',
  'zoom',
  'open',
  'press',
  'select',
  'move',
  'over',
  'this',
  'that',
  'our',
  'your',
]);

const SYNONYMS: Record<string, string[]> = {
  upgrade: ['plan', 'pricing', 'pro', 'subscribe', 'subscription', 'tier', 'billing'],
  plan: ['upgrade', 'pricing', 'tier', 'subscription', 'pro'],
  promo: ['code', 'coupon', 'discount', 'voucher', 'offer'],
  code: ['promo', 'coupon', 'discount', 'voucher'],
  coupon: ['promo', 'code', 'discount', 'voucher'],
  discount: ['promo', 'code', 'coupon'],
  analytics: ['metrics', 'charts', 'chart', 'growth', 'stats', 'reports', 'insights', 'performance'],
  metrics: ['analytics', 'stats', 'kpi', 'revenue', 'mrr', 'growth'],
  mrr: ['revenue', 'recurring', 'growth', 'monthly'],
  growth: ['mrr', 'revenue', 'chart', 'trend', 'analytics'],
  billing: ['invoice', 'invoices', 'payment', 'payments', 'subscription', 'plan', 'plans'],
  invoice: ['billing', 'receipt', 'payment'],
  settings: ['preferences', 'config', 'configuration', 'options', 'account'],
  preferences: ['settings', 'options', 'config'],
  overview: ['home', 'dashboard', 'summary'],
  input: ['field', 'textbox', 'box'],
  button: ['btn', 'cta', 'action'],
  tab: ['nav', 'view', 'section'],
  card: ['tile', 'panel', 'widget', 'metric'],
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\bzoom\s+\d+(?:\.\d+)?x?\b/g, ' ')
    .replace(/\b\d+(?:\.\d+)?x\b/g, ' ')
    .replace(/["'“”][^"'“”]*["'“”]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length > 1 && !STOP_WORDS.has(tok));
}

function expandWithSynonyms(tokens: string[]): Map<string, number> {
  const weighted = new Map<string, number>();
  for (const tok of tokens) {
    weighted.set(tok, Math.max(weighted.get(tok) ?? 0, 1.0));
    const syns = SYNONYMS[tok];
    if (syns) {
      for (const syn of syns) {
        if (!weighted.has(syn)) {
          weighted.set(syn, 0.55);
        }
      }
    }
  }
  return weighted;
}

export function matchElementSemantically(
  cue: ScriptCue,
  catalog: CatalogElement[],
): { element: CatalogElement | null; score: number } {
  if (!catalog.length) {
    return { element: null, score: 0 };
  }

  // Strip quoted type payload so "PILOT50" doesn't pollute target input matching
  const targetHint = cue.rawInstruction.split(',')[0] ?? cue.rawInstruction;
  let queryTokens = tokenize(targetHint);
  if (queryTokens.length === 0) {
    queryTokens = tokenize(cue.rawInstruction);
  }
  if (queryTokens.length === 0 && cue.anchorText) {
    queryTokens = tokenize(cue.anchorText);
  }

  const expanded = expandWithSynonyms(queryTokens);
  const rawHintLower = targetHint
    .toLowerCase()
    .replace(/["'“”][^"'“”]*["'“”]/g, ' ')
    .replace(/\b(?:click|hover|scroll|type|enter|into|on|the|zoom)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const wantsTab = /\btab\b/i.test(cue.rawInstruction);
  const wantsButton = /\b(?:button|btn|modal|cta)\b/i.test(cue.rawInstruction);
  const wantsCard = /\b(?:card|metric|widget|chart)\b/i.test(cue.rawInstruction);
  const wantsInput = cue.actionType === 'type' || /\b(?:input|field|box|code|promo)\b/i.test(cue.rawInstruction);

  let best: CatalogElement | null = null;
  let bestScore = 0;

  for (const el of catalog) {
    let textScore = 0;

    const testIdLower = (el.testId ?? '').toLowerCase();
    const ariaLower = (el.ariaLabel ?? '').toLowerCase();
    const labelLower = (el.label ?? '').toLowerCase();
    const placeholderLower = (el.placeholder ?? '').toLowerCase();
    const roleLower = (el.role ?? '').toLowerCase();
    const tagLower = (el.tag ?? '').toLowerCase();

    const fieldText = `${testIdLower} ${ariaLower} ${labelLower} ${placeholderLower} ${roleLower}`;

    for (const [token, weight] of expanded.entries()) {
      const re = new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (testIdLower) {
        if (re.test(testIdLower.replace(/[-_]/g, ' '))) textScore += 16 * weight;
        else if (testIdLower.includes(token)) textScore += 10 * weight;
      }
      if (ariaLower) {
        if (re.test(ariaLower)) textScore += 14 * weight;
        else if (ariaLower.includes(token)) textScore += 8 * weight;
      }
      if (labelLower) {
        if (re.test(labelLower)) textScore += 12 * weight;
        else if (labelLower.includes(token)) textScore += 6 * weight;
      }
      if (placeholderLower) {
        if (re.test(placeholderLower)) textScore += 14 * weight;
        else if (placeholderLower.includes(token)) textScore += 8 * weight;
      }
      if (roleLower && re.test(roleLower)) {
        textScore += 4 * weight;
      }
      if (fieldText.includes(token) && labelLower.length > 0 && labelLower.length <= 40) {
        textScore += 2 * weight;
      }
    }

    // Exact phrase boost
    if (rawHintLower.length >= 3) {
      if (labelLower && labelLower.includes(rawHintLower)) textScore += 12;
      if (ariaLower && ariaLower.includes(rawHintLower)) textScore += 12;
      if (placeholderLower && placeholderLower.includes(rawHintLower)) textScore += 12;
    }

    // Ignore elements with zero textual/attribute relevance (except bare scroll cues)
    if (textScore <= 0) {
      if (cue.actionType === 'scroll' && queryTokens.length === 0 && el.boundingBox.height >= 200) {
        const scrollScore = 6;
        if (scrollScore > bestScore) {
          bestScore = scrollScore;
          best = el;
        }
      }
      continue;
    }

    let score = textScore;

    // Action/tag affinity boosts only refine genuine matches
    if (wantsInput) {
      if (tagLower === 'input' || tagLower === 'textarea') score += 20;
      else score -= 6;
    }
    if (wantsTab) {
      if (roleLower === 'tab' || testIdLower.includes('tab')) score += 10;
    }
    if (wantsButton) {
      if (tagLower === 'button' || roleLower === 'button' || tagLower === 'a') score += 10;
    }
    if (wantsCard) {
      if (testIdLower.includes('card') || roleLower === 'region' || tagLower === 'article' || tagLower === 'section') {
        score += 8;
      }
    }
    if (cue.actionType === 'click' && (tagLower === 'button' || tagLower === 'a' || roleLower === 'tab' || roleLower === 'button' || roleLower === 'switch')) {
      score += 4;
    }
    if (cue.actionType === 'scroll' && el.boundingBox.height >= 200) {
      score += 6;
    }

    // Mild preference for more specific (smaller area) elements on ties
    const area = Math.max(1, el.boundingBox.width * el.boundingBox.height);
    if (area > 600_000) {
      score -= 4;
    }

    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }

  return { element: best, score: Math.max(0, bestScore) };
}

function snapToNearestElement(
  targetX: number,
  targetY: number,
  catalog: CatalogElement[],
): CatalogElement | null {
  if (!catalog.length) return null;

  let best: CatalogElement | null = null;
  let bestDist = Infinity;

  for (const el of catalog) {
    const cx = el.boundingBox.x + el.boundingBox.width / 2;
    const cy = el.boundingBox.y + el.boundingBox.height / 2;
    const inside =
      targetX >= el.boundingBox.x &&
      targetX <= el.boundingBox.x + el.boundingBox.width &&
      targetY >= el.boundingBox.y &&
      targetY <= el.boundingBox.y + el.boundingBox.height;

    const dist = Math.hypot(targetX - cx, targetY - cy) * (inside ? 0.5 : 1.0);
    if (dist < bestDist) {
      bestDist = dist;
      best = el;
    }
  }

  return best;
}

async function collectDomCatalog(page: any): Promise<CatalogElement[]> {
  if (!page || typeof page.evaluate !== 'function') {
    return [];
  }

  try {
    const result = await page.evaluate(() => {
      const selectorQuery = [
        'button',
        'a[href]',
        'input',
        'select',
        'textarea',
        '[role="button"]',
        '[role="tab"]',
        '[role="switch"]',
        '[role="menuitem"]',
        '[tabindex]:not([tabindex="-1"])',
        '[data-testid]',
        '[aria-label]',
      ].join(', ');

      const nodes = Array.from(document.querySelectorAll(selectorQuery));
      const seen = new Set<Element>();

      const buildSelector = (el: Element): string => {
        const testId = el.getAttribute('data-testid');
        if (testId) {
          const sel = `[data-testid="${testId.replace(/"/g, '\\"')}"]`;
          if (document.querySelectorAll(sel).length === 1) return sel;
        }

        if (el.id) {
          const escaped =
            typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
              ? CSS.escape(el.id)
              : el.id.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
          const sel = `#${escaped}`;
          if (document.querySelectorAll(sel).length === 1) return sel;
        }

        const ariaLabel = el.getAttribute('aria-label');
        if (ariaLabel) {
          const sel = `${el.tagName.toLowerCase()}[aria-label="${ariaLabel.replace(/"/g, '\\"')}"]`;
          if (document.querySelectorAll(sel).length === 1) return sel;
        }

        const placeholder = el.getAttribute('placeholder');
        if (placeholder) {
          const sel = `${el.tagName.toLowerCase()}[placeholder="${placeholder.replace(/"/g, '\\"')}"]`;
          if (document.querySelectorAll(sel).length === 1) return sel;
        }

        const parts: string[] = [];
        let curr: Element | null = el;
        while (curr && curr.tagName.toLowerCase() !== 'body') {
          const currentEl: Element = curr;
          const tag = currentEl.tagName.toLowerCase();
          const parentEl: Element | null = currentEl.parentElement;
          if (!parentEl) {
            parts.unshift(tag);
            break;
          }
          const sameTagSiblings = Array.from(parentEl.children).filter(
            (child: Element) => child.tagName === currentEl.tagName,
          );
          if (sameTagSiblings.length > 1) {
            const idx = sameTagSiblings.indexOf(currentEl) + 1;
            parts.unshift(`${tag}:nth-of-type(${idx})`);
          } else {
            parts.unshift(tag);
          }
          curr = parentEl;
        }
        return parts.join(' > ');
      };

      const catalog: Array<{
        selector: string;
        tag: string;
        label: string;
        ariaLabel: string;
        placeholder: string;
        role: string;
        testId: string;
        boundingBox: { x: number; y: number; width: number; height: number };
      }> = [];

      for (const el of nodes) {
        if (seen.has(el)) continue;
        seen.add(el);

        const htmlEl = el as HTMLElement;
        const style = window.getComputedStyle(htmlEl);
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          parseFloat(style.opacity || '1') === 0
        ) {
          continue;
        }

        const rect = htmlEl.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;

        const text = (htmlEl.innerText || htmlEl.textContent || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 120);

        catalog.push({
          selector: buildSelector(el),
          tag: el.tagName.toLowerCase(),
          label: text,
          ariaLabel: el.getAttribute('aria-label') || '',
          placeholder: el.getAttribute('placeholder') || '',
          role: el.getAttribute('role') || '',
          testId: el.getAttribute('data-testid') || '',
          boundingBox: {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },
        });
      }

      return catalog;
    });

    return Array.isArray(result) ? result : [];
  } catch {
    return [];
  }
}

function extractNormalizedCoordsFromCall(callObj: any): { x: number; y: number } | null {
  if (!callObj || typeof callObj !== 'object') return null;
  const args = callObj.args ?? callObj.arguments ?? callObj.action ?? callObj;
  if (Array.isArray(args?.coordinate) && args.coordinate.length >= 2) {
    const x = Number(args.coordinate[0]);
    const y = Number(args.coordinate[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  }
  const x = Number(args?.x);
  const y = Number(args?.y);
  if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  return null;
}

async function resolveWithGeminiComputerUse(
  page: any,
  cue: ScriptCue,
  catalog: CatalogElement[],
  settings: StudioSettings,
): Promise<CatalogElement | null> {
  if (!settings.geminiApiKey || settings.simulationMode) {
    return null;
  }
  if (!page || typeof page.screenshot !== 'function') {
    return null;
  }

  try {
    const genaiModule: any = await import('@google/genai');
    const GoogleGenAI = genaiModule.GoogleGenAI ?? genaiModule.default?.GoogleGenAI;
    if (!GoogleGenAI) return null;

    const ai = new GoogleGenAI({ apiKey: settings.geminiApiKey, apiVersion: 'v1beta' });
    const screenshotBuf: Buffer = await page.screenshot({ type: 'png' });
    const base64Png = screenshotBuf.toString('base64');

    const candidateModels = Array.from(
      new Set([
        settings.computerUseModel || 'gemini-3-flash-preview',
        'gemini-3-flash-preview',
        'gemini-4-neon',
        'gemini-2.5-computer-use-preview',
      ]),
    );

    const prompt = `Locate the single UI element needed to perform this action on the current screen: "${cue.rawInstruction}" (context: "${cue.anchorText}"). Action type: ${cue.actionType}. Click or target the center of that element.`;

    for (const model of candidateModels) {
      // 1. Prefer the modern Gemini Interactions API (`computer_use` native tool on Gemini 3/4)
      if (typeof ai.interactions?.create === 'function') {
        try {
          const interaction = await ai.interactions.create({
            model,
            input: [
              { type: 'text', text: prompt },
              { type: 'image', data: base64Png, mime_type: 'image/png' },
            ],
            tools: [{ type: 'computer_use', environment: 'browser' }],
          });

          const outputs: any[] = Array.isArray(interaction?.outputs) ? interaction.outputs : [];
          for (const out of outputs) {
            const coords =
              extractNormalizedCoordsFromCall(out?.computer_use_call) ??
              extractNormalizedCoordsFromCall(out?.function_call) ??
              extractNormalizedCoordsFromCall(out);
            if (coords) {
              const pxX = (coords.x / 1000) * VIEWPORT_WIDTH;
              const pxY = (coords.y / 1000) * VIEWPORT_HEIGHT;
              const snapped = snapToNearestElement(pxX, pxY, catalog);
              if (snapped) {
                return snapped;
              }
            }
          }
        } catch {
          // Fall through to models.generateContent below
        }
      }

      // 2. Fallback: standard generateContent with computerUse tool
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                {
                  inlineData: {
                    mimeType: 'image/png',
                    data: base64Png,
                  },
                },
              ],
            },
          ],
          config: {
            tools: [{ computerUse: { environment: 'ENVIRONMENT_BROWSER' } }],
          },
        });

        const parts: any[] = response?.candidates?.[0]?.content?.parts ?? [];
        const fnCall = parts.find((p) => p?.functionCall)?.functionCall;
        const coords = extractNormalizedCoordsFromCall(fnCall);

        if (coords) {
          const pxX = (coords.x / 1000) * VIEWPORT_WIDTH;
          const pxY = (coords.y / 1000) * VIEWPORT_HEIGHT;
          const snapped = snapToNearestElement(pxX, pxY, catalog);
          if (snapped) {
            return snapped;
          }
        }
      } catch {
        // Try next fallback model
      }
    }
  } catch {
    return null;
  }

  return null;
}

async function executePrepTransition(
  page: any,
  action: CompiledAction,
): Promise<void> {
  if (!page || !action.verified) return;

  const cx = Math.round(action.boundingBox.x + action.boundingBox.width / 2);
  const cy = Math.round(action.boundingBox.y + action.boundingBox.height / 2);

  try {
    if (action.actionType === 'click') {
      let clicked = false;
      if (typeof page.locator === 'function' && action.selector) {
        const loc = page.locator(action.selector).first();
        if (typeof loc.click === 'function') {
          await loc.click({ timeout: 1500 });
          clicked = true;
        }
      }
      if (!clicked && page.mouse && typeof page.mouse.click === 'function') {
        await page.mouse.click(cx, cy);
      }
      await sleep(280);
    } else if (action.actionType === 'type') {
      let filled = false;
      const text = action.textToType ?? '';
      if (typeof page.locator === 'function' && action.selector) {
        const loc = page.locator(action.selector).first();
        if (typeof loc.fill === 'function') {
          await loc.fill(text, { timeout: 1500 });
          filled = true;
        } else if (typeof loc.click === 'function') {
          await loc.click({ timeout: 1500 });
          if (page.keyboard && typeof page.keyboard.type === 'function') {
            await page.keyboard.type(text);
            filled = true;
          }
        }
      }
      if (!filled && page.mouse && typeof page.mouse.click === 'function') {
        await page.mouse.click(cx, cy);
        if (page.keyboard && typeof page.keyboard.type === 'function') {
          await page.keyboard.type(text);
        }
      }
      await sleep(250);
    } else if (action.actionType === 'scroll') {
      if (page.mouse && typeof page.mouse.wheel === 'function') {
        await page.mouse.wheel(0, action.scrollDeltaY ?? 400);
      }
      await sleep(260);
    }
  } catch {
    // Non-fatal during prep transition so subsequent cues can still attempt matching
  }
}

export async function compileScriptCues(
  page: any,
  cues: ScriptCue[],
  settings: StudioSettings,
  onProgress?: (data: {
    cueId: string;
    index: number;
    total: number;
    status: string;
  }) => void,
): Promise<{ actions: CompiledAction[]; resetComplete: boolean }> {
  const initialUrl: string =
    page && typeof page.url === 'function' ? page.url() : '';

  let initialScroll = { scrollX: 0, scrollY: 0 };
  if (page && typeof page.evaluate === 'function') {
    try {
      const pos = await page.evaluate(() => ({
        scrollX: window.scrollX || 0,
        scrollY: window.scrollY || 0,
      }));
      if (pos && typeof pos === 'object' && 'scrollX' in pos && 'scrollY' in pos) {
        initialScroll = {
          scrollX: Number(pos.scrollX) || 0,
          scrollY: Number(pos.scrollY) || 0,
        };
      }
    } catch {
      // Ignore if evaluate fails
    }
  }

  const actions: CompiledAction[] = [];

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    onProgress?.({
      cueId: cue.id,
      index: i,
      total: cues.length,
      status: 'scanning_dom',
    });

    const catalog = await collectDomCatalog(page);

    let matched: CatalogElement | null = null;
    let sourceLabel = 'semantic';

    if (settings.geminiApiKey && !settings.simulationMode) {
      onProgress?.({
        cueId: cue.id,
        index: i,
        total: cues.length,
        status: 'calling_computer_use',
      });
      matched = await resolveWithGeminiComputerUse(page, cue, catalog, settings);
      if (matched) {
        sourceLabel = 'gemini_computer_use';
      }
    }

    if (!matched) {
      const semantic = matchElementSemantically(cue, catalog);
      if (semantic.element && semantic.score > 0) {
        matched = semantic.element;
      }
    }

    const fallbackBox: BoundingBox = { x: 0, y: 0, width: 0, height: 0 };
    const box = matched?.boundingBox ?? fallbackBox;
    const centerX = matched
      ? Math.round(box.x + box.width / 2)
      : Math.round(VIEWPORT_WIDTH / 2);
    const centerY = matched
      ? Math.round(box.y + box.height / 2)
      : Math.round(VIEWPORT_HEIGHT / 2);

    const compiled: CompiledAction = {
      cueId: cue.id,
      actionType: cue.actionType,
      selector: matched?.selector ?? '',
      fallbackCoords: { x: centerX, y: centerY },
      boundingBox: box,
      zoomLevel: cue.zoomLevel ?? (cue.actionType === 'click' || cue.actionType === 'type' ? 1.5 : 1.0),
      ...(cue.textToType !== undefined ? { textToType: cue.textToType } : {}),
      ...(cue.scrollDeltaY !== undefined ? { scrollDeltaY: cue.scrollDeltaY } : {}),
      verified: Boolean(matched && matched.selector && box.width > 0 && box.height > 0),
      targetLabel: matched
        ? matched.label || matched.ariaLabel || matched.placeholder || matched.testId || matched.tag
        : undefined,
      ...(!matched
        ? { error: `No matching interactive element found for "${cue.rawInstruction}"` }
        : {}),
    };

    actions.push(compiled);

    onProgress?.({
      cueId: cue.id,
      index: i,
      total: cues.length,
      status: compiled.verified ? `verified (${sourceLabel})` : 'unmatched',
    });

    if (
      compiled.verified &&
      (compiled.actionType === 'click' ||
        compiled.actionType === 'type' ||
        compiled.actionType === 'scroll')
    ) {
      await executePrepTransition(page, compiled);
    }
  }

  let resetComplete = false;
  if (settings.autoResetAfterPrep !== false && page) {
    try {
      const currentUrl = typeof page.url === 'function' ? page.url() : initialUrl;
      if (currentUrl !== initialUrl && typeof page.goto === 'function' && initialUrl) {
        await page.goto(initialUrl, { waitUntil: 'domcontentloaded' });
      } else if (typeof page.reload === 'function') {
        await page.reload({ waitUntil: 'domcontentloaded' });
      } else if (typeof page.goto === 'function' && initialUrl) {
        await page.goto(initialUrl, { waitUntil: 'domcontentloaded' });
      }

      if (typeof page.evaluate === 'function') {
        await page.evaluate(
          ({ x, y }: { x: number; y: number }) => {
            window.scrollTo(x, y);
          },
          { x: initialScroll.scrollX, y: initialScroll.scrollY },
        );
      }
      resetComplete = true;
    } catch {
      resetComplete = false;
    }
  }

  return { actions, resetComplete };
}
