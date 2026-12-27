import { webContents, type WebContents } from 'electron';
import { chromium, type Browser, type Page } from 'playwright-core';
import type { BoundingBox, GazeCandidate } from '../src/types/schema';

/**
 * Playwright's connectOverCDP filters out CDP targets with type === "webview".
 * This adapter implements the subset of the Playwright Page API used by CuePilot
 * directly on Electron's WebContents so <webview> targets always work reliably.
 */
function createWebContentsPageAdapter(wc: WebContents): Page {
  const evalInGuest = async (fnOrExpr: unknown, arg?: unknown): Promise<any> => {
    if (typeof fnOrExpr === 'string') {
      return wc.executeJavaScript(fnOrExpr, true);
    }
    if (typeof fnOrExpr === 'function') {
      const fnSource = fnOrExpr.toString();
      const serializedArg = arg === undefined ? 'undefined' : JSON.stringify(arg);
      return wc.executeJavaScript(`(${fnSource})(${serializedArg})`, true);
    }
    return undefined;
  };

  const makeLocator = (selector: string): any => {
    const loc: any = {
      first: () => loc,
      boundingBox: async (): Promise<BoundingBox | null> => {
        return evalInGuest((sel: string) => {
          const el = document.querySelector(sel);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return null;
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        }, selector);
      },
      click: async () => {
        const box = await loc.boundingBox();
        if (box) {
          const cx = Math.round(box.x + box.width / 2);
          const cy = Math.round(box.y + box.height / 2);
          wc.sendInputEvent({ type: 'mouseMove', x: cx, y: cy });
          wc.sendInputEvent({ type: 'mouseDown', x: cx, y: cy, button: 'left', clickCount: 1 });
          wc.sendInputEvent({ type: 'mouseUp', x: cx, y: cy, button: 'left', clickCount: 1 });
        } else {
          await evalInGuest((sel: string) => {
            const el = document.querySelector(sel) as HTMLElement | null;
            el?.click?.();
          }, selector);
        }
      },
      fill: async (value: string) => {
        await evalInGuest(
          ({ sel, val }: { sel: string; val: string }) => {
            const el = document.querySelector(sel) as HTMLInputElement | HTMLTextAreaElement | null;
            if (!el) return;
            el.focus();
            el.value = val;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          },
          { sel: selector, val: value }
        );
      },
    };
    return loc;
  };

  let lastX = 0;
  let lastY = 0;

  const adapter = {
    isClosed: () => wc.isDestroyed(),
    url: () => (wc.isDestroyed() ? '' : wc.getURL()),
    goto: async (url: string) => {
      await wc.loadURL(url);
      return null;
    },
    reload: async () => {
      wc.reload();
      return null;
    },
    evaluate: evalInGuest,
    screenshot: async (opts?: { type?: 'png' | 'jpeg'; quality?: number }) => {
      const img = await wc.capturePage();
      if (opts?.type === 'jpeg') {
        return img.toJPEG(opts.quality ?? 80);
      }
      return img.toPNG();
    },
    locator: (selector: string) => makeLocator(selector),
    mouse: {
      move: async (x: number, y: number) => {
        lastX = Math.round(x);
        lastY = Math.round(y);
        wc.sendInputEvent({ type: 'mouseMove', x: lastX, y: lastY });
      },
      down: async () => {
        wc.sendInputEvent({ type: 'mouseDown', x: lastX, y: lastY, button: 'left', clickCount: 1 });
      },
      up: async () => {
        wc.sendInputEvent({ type: 'mouseUp', x: lastX, y: lastY, button: 'left', clickCount: 1 });
      },
      click: async (x: number, y: number) => {
        lastX = Math.round(x);
        lastY = Math.round(y);
        wc.sendInputEvent({ type: 'mouseMove', x: lastX, y: lastY });
        wc.sendInputEvent({ type: 'mouseDown', x: lastX, y: lastY, button: 'left', clickCount: 1 });
        wc.sendInputEvent({ type: 'mouseUp', x: lastX, y: lastY, button: 'left', clickCount: 1 });
      },
      wheel: async (deltaX: number, deltaY: number) => {
        wc.sendInputEvent({
          type: 'mouseWheel',
          x: lastX,
          y: lastY,
          deltaX: -Math.round(deltaX),
          deltaY: -Math.round(deltaY),
        });
      },
    },
    keyboard: {
      type: async (text: string) => {
        await wc.insertText(text);
      },
      insertText: async (text: string) => {
        await wc.insertText(text);
      },
    },
  };

  return adapter as unknown as Page;
}

export class CDPController {
  private cdpPort: number;
  private browser: Browser | null = null;
  private attachedWebContentsId: number | null = null;
  private guestPage: Page | null = null;
  private guestTag = `cuepilot_guest_${Math.random().toString(36).slice(2, 10)}`;

  constructor(cdpPort: number) {
    this.cdpPort = cdpPort;
  }

  public getAttachedWebContents(): WebContents | null {
    if (this.attachedWebContentsId == null) return null;
    const wc = webContents.fromId(this.attachedWebContentsId);
    if (!wc || wc.isDestroyed()) return null;
    return wc;
  }

  public getAttachedWebContentsId(): number | null {
    return this.attachedWebContentsId;
  }

  private async injectGuestMarker(wc: WebContents): Promise<void> {
    if (wc.isDestroyed()) return;
    try {
      await wc.executeJavaScript(
        `window.__CUEPILOT_GUEST__ = true; window.__CUEPILOT_GUEST_TAG__ = ${JSON.stringify(this.guestTag)};`,
        true
      );
    } catch {
      // Page may still be transitioning
    }
  }

  public async attachWebview(
    webContentsId: number,
    defaultDemoUrl: string
  ): Promise<{ ok: boolean; url: string; defaultDemoUrl: string }> {
    const wc = webContents.fromId(webContentsId);
    if (!wc || wc.isDestroyed()) {
      return { ok: false, url: '', defaultDemoUrl };
    }

    this.attachedWebContentsId = webContentsId;
    this.guestPage = null;

    const retag = () => {
      void this.injectGuestMarker(wc);
    };

    wc.removeAllListeners('dom-ready');
    wc.on('dom-ready', retag);
    wc.on('did-finish-load', retag);
    wc.on('did-navigate', retag);
    wc.on('did-navigate-in-page', retag);

    await this.injectGuestMarker(wc);

    // Attempt CDP connection proactively (non-fatal if page still warming up)
    try {
      await this.getPage();
    } catch {
      // Will retry lazily on first Playwright operation
    }

    const url = wc.getURL() || defaultDemoUrl;
    return { ok: true, url, defaultDemoUrl };
  }

  public async getPage(): Promise<Page> {
    const wc = this.getAttachedWebContents();
    if (!wc) {
      throw new Error('No target webview is attached');
    }

    await this.injectGuestMarker(wc);

    if (this.guestPage && !this.guestPage.isClosed()) {
      try {
        const isGuest = await this.guestPage.evaluate(
          (tag) =>
            Boolean((window as unknown as Record<string, unknown>).__CUEPILOT_GUEST__) &&
            (window as unknown as Record<string, unknown>).__CUEPILOT_GUEST_TAG__ === tag,
          this.guestTag
        );
        if (isGuest) return this.guestPage;
      } catch {
        this.guestPage = null;
      }
    }

    if (!this.browser || !this.browser.isConnected()) {
      const endpoint = `http://127.0.0.1:${this.cdpPort}`;
      this.browser = await chromium.connectOverCDP(endpoint);
    }

    const targetUrl = wc.getURL();
    const scanPages = async (): Promise<Page | null> => {
      if (!this.browser) return null;
      let fallbackGuest: Page | null = null;
      let urlMatchedGuest: Page | null = null;
      for (const ctx of this.browser.contexts()) {
        for (const page of ctx.pages()) {
          if (page.isClosed()) continue;
          try {
            const info = await page.evaluate((tag) => {
              const w = window as unknown as Record<string, unknown>;
              const isStudioHost =
                document.title === 'CuePilot Studio' ||
                Boolean(document.querySelector('[data-testid="btn-map-actions"]'));
              return {
                match:
                  w.__CUEPILOT_GUEST_TAG__ === tag
                    ? 'exact'
                    : w.__CUEPILOT_GUEST__ === true
                      ? 'guest'
                      : 'none',
                isStudioHost,
                href: window.location.href,
              };
            }, this.guestTag);
            if (info.isStudioHost) continue;
            if (info.match === 'exact') return page;
            if (info.match === 'guest' && !fallbackGuest) fallbackGuest = page;
            if (targetUrl && info.href === targetUrl && !urlMatchedGuest) {
              urlMatchedGuest = page;
            }
          } catch {
            // Skip inaccessible targets (devtools, crashed pages)
          }
        }
      }
      return fallbackGuest || urlMatchedGuest;
    };

    const found = await scanPages();
    if (found) {
      this.guestPage = found;
      return found;
    }

    // Re-inject marker and force a fresh CDP reconnect once in case the target list was stale.
    await new Promise((resolve) => setTimeout(resolve, 150));
    await this.injectGuestMarker(wc);
    try {
      await this.browser?.close();
    } catch {
      // ignore disconnect errors
    }
    this.browser = await chromium.connectOverCDP(`http://127.0.0.1:${this.cdpPort}`);
    const retried = await scanPages();
    if (retried) {
      this.guestPage = retried;
      return retried;
    }

    // Electron exposes <webview> targets with CDP type "webview", which Playwright filters out of
    // ctx.pages(). Fall back to a direct WebContents Page adapter so all actions work reliably.
    const adapter = createWebContentsPageAdapter(wc);
    this.guestPage = adapter;
    return adapter;
  }

  public async navigate(url: string): Promise<{ ok: boolean; url: string }> {
    const wc = this.getAttachedWebContents();
    if (!wc) {
      throw new Error('No target webview is attached');
    }
    const normalized =
      url.startsWith('http://') || url.startsWith('https://') || url.startsWith('file://')
        ? url
        : `https://${url}`;
    await wc.loadURL(normalized);
    await this.injectGuestMarker(wc);
    this.guestPage = null;
    return { ok: true, url: wc.getURL() || normalized };
  }

  public async getElementsInRadius(
    x: number,
    y: number,
    radiusPx: number
  ): Promise<GazeCandidate[]> {
    const page = await this.getPage();
    return page.evaluate(
      ({ gx, gy, radius }) => {
        const selectorQuery =
          'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="switch"], [tabindex]:not([tabindex="-1"])';

        const cssEscape = (str: string) => {
          if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
            return CSS.escape(str);
          }
          return str.replace(/([^a-zA-Z0-9_-])/g, '\\$1');
        };

        const buildUniqueSelector = (el: Element): string => {
          const htmlEl = el as HTMLElement;
          if (htmlEl.dataset && htmlEl.dataset.testid) {
            const candidate = `[data-testid="${cssEscape(htmlEl.dataset.testid)}"]`;
            if (document.querySelectorAll(candidate).length === 1) return candidate;
          }
          if (el.id) {
            const candidate = `#${cssEscape(el.id)}`;
            if (document.querySelectorAll(candidate).length === 1) return candidate;
          }
          const aria = el.getAttribute('aria-label');
          if (aria) {
            const candidate = `${el.tagName.toLowerCase()}[aria-label="${cssEscape(aria)}"]`;
            if (document.querySelectorAll(candidate).length === 1) return candidate;
          }
          const parts: string[] = [];
          let curr: Element | null = el;
          while (curr && curr !== document.body && curr !== document.documentElement) {
            if (curr.id) {
              parts.unshift(`#${cssEscape(curr.id)}`);
              break;
            }
            const tag = curr.tagName.toLowerCase();
            const parentEl: Element | null = curr.parentElement;
            if (parentEl) {
              const siblings = Array.from(parentEl.children).filter(
                (c: Element) => c.tagName === curr!.tagName
              );
              if (siblings.length > 1) {
                const idx = siblings.indexOf(curr) + 1;
                parts.unshift(`${tag}:nth-of-type(${idx})`);
              } else {
                parts.unshift(tag);
              }
            } else {
              parts.unshift(tag);
            }
            curr = parentEl;
            const joined = parts.join(' > ');
            if (document.querySelectorAll(joined).length === 1) return joined;
          }
          return parts.join(' > ') || el.tagName.toLowerCase();
        };

        const getLabel = (el: Element): string => {
          const aria = el.getAttribute('aria-label');
          if (aria && aria.trim()) return aria.trim();
          const title = el.getAttribute('title');
          if (title && title.trim()) return title.trim();
          const placeholder = el.getAttribute('placeholder');
          if (placeholder && placeholder.trim()) return placeholder.trim();
          const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
          if (text) return text.slice(0, 64);
          return el.tagName.toLowerCase();
        };

        const els = Array.from(document.querySelectorAll(selectorQuery));
        const results: Array<{
          id: string;
          tag: string;
          label: string;
          selector: string;
          boundingBox: { x: number; y: number; width: number; height: number };
          distancePx: number;
        }> = [];

        let idx = 0;
        for (const el of els) {
          const rect = el.getBoundingClientRect();
          if (rect.width <= 1 || rect.height <= 1) continue;
          const style = window.getComputedStyle(el);
          if (
            style.display === 'none' ||
            style.visibility === 'hidden' ||
            parseFloat(style.opacity || '1') <= 0.01
          ) {
            continue;
          }
          // Distance from point (gx, gy) to rectangle
          const dx = Math.max(rect.left - gx, 0, gx - rect.right);
          const dy = Math.max(rect.top - gy, 0, gy - rect.bottom);
          const edgeDist = Math.hypot(dx, dy);
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          const centerDist = Math.hypot(cx - gx, cy - gy);

          if (edgeDist > radius) continue;

          idx += 1;
          results.push({
            id: el.id || (el as HTMLElement).dataset?.testid || `cand_${idx}`,
            tag: el.tagName.toLowerCase(),
            label: getLabel(el),
            selector: buildUniqueSelector(el),
            boundingBox: {
              x: Math.round(rect.left),
              y: Math.round(rect.top),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            },
            distancePx: Math.round(Math.min(edgeDist, centerDist)),
          });
        }

        results.sort((a, b) => a.distancePx - b.distancePx);
        return results.slice(0, 5);
      },
      { gx: x, gy: y, radius: radiusPx }
    );
  }

  public async pickElement(): Promise<{
    selector: string;
    boundingBox: BoundingBox;
    label: string;
  } | null> {
    const page = await this.getPage();
    return page.evaluate(() => {
      return new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.style.position = 'fixed';
        overlay.style.pointerEvents = 'none';
        overlay.style.zIndex = '2147483647';
        overlay.style.border = '2px solid #6366f1';
        overlay.style.background = 'rgba(99, 102, 241, 0.16)';
        overlay.style.borderRadius = '6px';
        overlay.style.transition = 'all 60ms ease-out';
        overlay.style.display = 'none';

        const badge = document.createElement('div');
        badge.style.position = 'fixed';
        badge.style.pointerEvents = 'none';
        badge.style.zIndex = '2147483647';
        badge.style.background = '#18181b';
        badge.style.color = '#e0e7ff';
        badge.style.border = '1px solid #6366f1';
        badge.style.borderRadius = '4px';
        badge.style.padding = '2px 6px';
        badge.style.fontSize = '11px';
        badge.style.fontFamily = 'ui-monospace, SFMono-Regular, monospace';
        badge.style.display = 'none';

        document.body.appendChild(overlay);
        document.body.appendChild(badge);

        const cssEscape = (str: string) => {
          if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
            return CSS.escape(str);
          }
          return str.replace(/([^a-zA-Z0-9_-])/g, '\\$1');
        };

        const buildSelector = (el: Element): string => {
          const htmlEl = el as HTMLElement;
          if (htmlEl.dataset?.testid) {
            const c = `[data-testid="${cssEscape(htmlEl.dataset.testid)}"]`;
            if (document.querySelectorAll(c).length === 1) return c;
          }
          if (el.id) {
            const c = `#${cssEscape(el.id)}`;
            if (document.querySelectorAll(c).length === 1) return c;
          }
          const aria = el.getAttribute('aria-label');
          if (aria) {
            const c = `${el.tagName.toLowerCase()}[aria-label="${cssEscape(aria)}"]`;
            if (document.querySelectorAll(c).length === 1) return c;
          }
          const parts: string[] = [];
          let curr: Element | null = el;
          while (curr && curr !== document.body && curr !== document.documentElement) {
            if (curr.id) {
              parts.unshift(`#${cssEscape(curr.id)}`);
              break;
            }
            const tag = curr.tagName.toLowerCase();
            const parentEl: Element | null = curr.parentElement;
            if (parentEl) {
              const siblings = Array.from(parentEl.children).filter(
                (c: Element) => c.tagName === curr!.tagName
              );
              parts.unshift(
                siblings.length > 1 ? `${tag}:nth-of-type(${siblings.indexOf(curr) + 1})` : tag
              );
            } else {
              parts.unshift(tag);
            }
            curr = parentEl;
            const joined = parts.join(' > ');
            if (document.querySelectorAll(joined).length === 1) return joined;
          }
          return parts.join(' > ') || el.tagName.toLowerCase();
        };

        const getLabel = (el: Element): string => {
          return (
            el.getAttribute('aria-label')?.trim() ||
            el.getAttribute('title')?.trim() ||
            el.getAttribute('placeholder')?.trim() ||
            (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 64) ||
            el.tagName.toLowerCase()
          );
        };

        let hoveredEl: Element | null = null;

        const cleanup = () => {
          document.removeEventListener('mousemove', onMove, true);
          document.removeEventListener('click', onClick, true);
          document.removeEventListener('keydown', onKeyDown, true);
          delete (window as unknown as Record<string, unknown>).__CUEPILOT_CANCEL_PICK__;
          overlay.remove();
          badge.remove();
        };

        const onMove = (e: MouseEvent) => {
          const target = document.elementFromPoint(e.clientX, e.clientY);
          if (!target || target === overlay || target === badge) return;
          hoveredEl = target;
          const r = target.getBoundingClientRect();
          overlay.style.display = 'block';
          overlay.style.left = `${r.left}px`;
          overlay.style.top = `${r.top}px`;
          overlay.style.width = `${r.width}px`;
          overlay.style.height = `${r.height}px`;

          badge.style.display = 'block';
          badge.textContent = `${target.tagName.toLowerCase()}: ${getLabel(target).slice(0, 32)}`;
          badge.style.left = `${Math.max(8, Math.min(window.innerWidth - 220, r.left))}px`;
          badge.style.top = `${Math.max(8, r.top - 24)}px`;
        };

        const onClick = (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          const el = hoveredEl || document.elementFromPoint(e.clientX, e.clientY);
          cleanup();
          if (!el) {
            resolve(null);
            return;
          }
          const r = el.getBoundingClientRect();
          resolve({
            selector: buildSelector(el),
            boundingBox: {
              x: Math.round(r.left),
              y: Math.round(r.top),
              width: Math.round(r.width),
              height: Math.round(r.height),
            },
            label: getLabel(el),
          });
        };

        const onKeyDown = (e: KeyboardEvent) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            cleanup();
            resolve(null);
          }
        };

        (window as unknown as Record<string, unknown>).__CUEPILOT_CANCEL_PICK__ = () => {
          cleanup();
          resolve(null);
        };

        document.addEventListener('mousemove', onMove, true);
        document.addEventListener('click', onClick, true);
        document.addEventListener('keydown', onKeyDown, true);
      });
    });
  }

  public async cancelPickElement(): Promise<void> {
    const wc = this.getAttachedWebContents();
    if (!wc || wc.isDestroyed()) return;
    try {
      await wc.executeJavaScript(
        `if (typeof window.__CUEPILOT_CANCEL_PICK__ === 'function') { window.__CUEPILOT_CANCEL_PICK__(); }`,
        true
      );
    } catch {
      // ignore if page navigated or closed
    }
  }

  public async resolveSelectorBox(selector: string): Promise<BoundingBox | null> {
    const page = await this.getPage();
    return page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
    }, selector);
  }

  public async captureViewportFrameJpeg(
    quality = 75,
    width = 640,
    height = 360
  ): Promise<string> {
    const wc = this.getAttachedWebContents();
    if (!wc) {
      throw new Error('No target webview is attached');
    }
    const img = await wc.capturePage();
    const resized =
      width > 0 && height > 0
        ? img.resize({ width, height, quality: 'good' })
        : img;
    const clampedQuality = Math.max(10, Math.min(100, Math.round(quality)));
    const buf = resized.toJPEG(clampedQuality);
    return buf.toString('base64');
  }

  public async getCaptureSourceId(
    webContentsId?: number,
    requestWebContents?: WebContents
  ): Promise<string> {
    const targetId = webContentsId ?? this.attachedWebContentsId;
    if (targetId == null) {
      throw new Error('No target webview is attached');
    }
    const wc = webContents.fromId(targetId);
    if (!wc || wc.isDestroyed()) {
      throw new Error(`WebContents ${targetId} not found`);
    }
    return wc.getMediaSourceId(requestWebContents ?? wc);
  }

  public async dispose(): Promise<void> {
    this.guestPage = null;
    if (this.browser) {
      try {
        await this.browser.close();
      } catch {
        // ignore
      }
      this.browser = null;
    }
  }
}
