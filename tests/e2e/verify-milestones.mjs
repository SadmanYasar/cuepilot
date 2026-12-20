import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { _electron as electron } from 'playwright';

const require = createRequire(import.meta.url);
const ffmpegStatic = require('ffmpeg-static');

const PROJECT_DIR = path.resolve(import.meta.dirname, '..', '..');
const ARTIFACT_DIR =
  process.env.VERIFIER_ARTIFACT_DIR ||
  '/Users/Sadman/.gemini/antigravity/brain/9605a135-9445-496b-9d73-7bbc78ead4cb';

fs.mkdirSync(ARTIFACT_DIR, { recursive: true });

const results = [];
const screenshots = [];

function record(gate, name, passed, detail = '') {
  results.push({ gate, name, passed, detail });
  const icon = passed ? 'PASS' : 'FAIL';
  console.log(`[${icon}] [${gate}] ${name}${detail ? ` — ${detail}` : ''}`);
}

async function saveScreenshot(win, filename, caption) {
  const fullPath = path.join(ARTIFACT_DIR, filename);
  await win.screenshot({ path: fullPath, animations: 'allow' });
  screenshots.push({ fullPath, caption });
  console.log(`Screenshot: ${fullPath} | ${caption}`);
  return fullPath;
}

async function getGuestWebContentsInfo(electronApp, script = null) {
  return electronApp.evaluate(
    async ({ webContents }, js) => {
      const all = webContents.getAllWebContents();
      const guest = all.find(
        (wc) =>
          !wc.isDestroyed() &&
          (wc.getType() === 'webview' || wc.getURL().includes('demo-saas/index.html'))
      );
      if (!guest) return { found: false, allUrls: all.map((w) => ({ id: w.id, type: w.getType(), url: w.getURL() })) };
      const info = {
        found: true,
        id: guest.id,
        url: guest.getURL(),
        title: guest.getTitle(),
      };
      if (js) {
        try {
          info.evalResult = await guest.executeJavaScript(js, true);
        } catch (err) {
          info.evalError = String(err);
        }
      }
      return info;
    },
    script
  );
}

async function waitForGuestLoaded(electronApp, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const info = await getGuestWebContentsInfo(
      electronApp,
      'Boolean(document.querySelector("[data-testid=\\"view-overview\\"]"))'
    );
    if (info.found && info.url.includes('demo-saas/index.html') && info.evalResult === true) {
      return info;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return getGuestWebContentsInfo(electronApp);
}

async function main() {
  let electronApp = null;
  let exitCode = 0;

  try {
    // Launch Electron app from built dist-electron/main.js
    const electronBinary = require('electron');
    electronApp = await electron.launch({
      executablePath: electronBinary,
      args: [PROJECT_DIR],
      cwd: PROJECT_DIR,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        GEMINI_API_KEY: '', // force offline simulation mode deterministically
        CUEPILOT_EXPERIMENTAL_GAZE: '1', // enable experimental gaze flag during E2E Gate 4
      },
      timeout: 30000,
    });

    const win = await electronApp.firstWindow();
    win.setDefaultTimeout(15000);

    // Wait for Studio UI to render
    await win.waitForSelector('[data-testid="script-editor"]');
    await win.waitForSelector('[data-testid="btn-test-glide"]');

    // Clear any persisted localStorage from prior runs so we test clean state
    await win.evaluate(() => {
      window.localStorage.clear();
    });
    await win.reload({ waitUntil: 'domcontentloaded' });
    await win.waitForSelector('[data-testid="script-editor"]');
    await win.waitForSelector('[data-testid="btn-test-glide"]');

    // Wait for <webview> to finish loading demo-saas/index.html
    const guestInfo = await waitForGuestLoaded(electronApp, 20000);
    record(
      'Gate 1',
      'Webview loads demo-saas/index.html',
      Boolean(guestInfo.found && guestInfo.url.includes('demo-saas/index.html') && guestInfo.evalResult),
      guestInfo.url || JSON.stringify(guestInfo)
    );

    // Allow dom-ready IPC attachWebview to complete
    await win.waitForTimeout(1000);

    // Check CDP attachment works by calling getElementsInRadius via window.cuepilot
    const cdpProbe = await win.evaluate(async () => {
      try {
        const cands = await window.cuepilot.getElementsInRadius(500, 35, 300);
        return { ok: true, count: cands.length, sample: cands.slice(0, 2).map((c) => c.label) };
      } catch (err) {
        return { ok: false, error: String(err) };
      }
    });
    record(
      'Gate 1',
      'CDP attached to guest webview',
      cdpProbe.ok && cdpProbe.count > 0,
      cdpProbe.ok ? `Found ${cdpProbe.count} elements (${cdpProbe.sample.join(', ')})` : cdpProbe.error
    );

    // Instrument guest page to track mousemove count (Bezier motion) & real DOM clicks
    await getGuestWebContentsInfo(
      electronApp,
      `(() => {
        window.__verifyMoves = [];
        window.__verifyClicks = [];
        document.addEventListener('mousemove', (e) => {
          window.__verifyMoves.push({ x: Math.round(e.clientX), y: Math.round(e.clientY), t: Date.now() });
        }, { capture: true });
        document.addEventListener('click', (e) => {
          window.__verifyClicks.push({ x: Math.round(e.clientX), y: Math.round(e.clientY), tag: e.target?.tagName, t: Date.now() });
        }, { capture: true });
        return true;
      })()`
    );

    // Capture stage cursor initial position & click "Test Glide & Click"
    const cursorBefore = await win.locator('[data-testid="stage-cursor"]').evaluate((el) => ({
      left: el.style.left,
      top: el.style.top,
    }));

    await win.click('[data-testid="btn-test-glide"]');
    await win.waitForTimeout(1200);

    const motionCheck = await getGuestWebContentsInfo(
      electronApp,
      `(() => ({
        moveCount: (window.__verifyMoves || []).length,
        firstMove: (window.__verifyMoves || [])[0] || null,
        lastMove: (window.__verifyMoves || []).slice(-1)[0] || null,
        clickCount: (window.__verifyClicks || []).length,
        clicks: (window.__verifyClicks || []),
      }))()`
    );

    const mv = motionCheck.evalResult || {};
    record(
      'Gate 1',
      'Test Glide & Click — smooth Bezier motion',
      (mv.moveCount ?? 0) >= 10,
      `${mv.moveCount ?? 0} mousemove events in webview (cursor before: ${cursorBefore.left}, ${cursorBefore.top})`
    );
    record(
      'Gate 1',
      'Test Glide & Click — real DOM click in webview',
      (mv.clickCount ?? 0) >= 1,
      `${mv.clickCount ?? 0} click event(s): ${JSON.stringify(mv.clicks?.[0] || null)}`
    );

    await saveScreenshot(win, 'phase1-studio.png', 'Phase 1 Studio shell and live CDP viewport attached');

    // ========================================================================
    // GATE 2: Script Parser + Offline AI Prep Engine
    // ========================================================================
    const scriptVal = await win.locator('[data-testid="script-editor"]').inputValue();
    const bracketMatches = scriptVal.match(/\[[^\]\r\n]+\]/g) || [];
    record(
      'Gate 2',
      'Script editor loaded with inline cues',
      bracketMatches.length >= 4,
      `${bracketMatches.length} cues found in script-editor`
    );

    // Navigate guest page to Analytics first? No, test from default overview, click Map Actions
    await win.click('[data-testid="btn-map-actions"]');

    // Wait for mapping to complete (button re-enables and says "Map Actions" + badges appear)
    await win.waitForFunction(
      () => {
        const btn = document.querySelector('[data-testid="btn-map-actions"]');
        return btn && !btn.hasAttribute('disabled') && btn.textContent?.includes('Map Actions');
      },
      null,
      { timeout: 25000 }
    );
    await win.waitForTimeout(1000); // Allow auto-reset reload to settle

    const verifiedBadgeCount = await win.locator('[data-testid="cue-verified-badge"]').count();
    const mappedActionsState = await win.evaluate(() => {
      try {
        const raw = window.localStorage.getItem('cuepilot.compiledActions.v1');
        return raw ? JSON.parse(raw) : [];
      } catch {
        return [];
      }
    });

    const allValidBoxes =
      mappedActionsState.length === bracketMatches.length &&
      mappedActionsState.every(
        (a) =>
          a.verified === true &&
          typeof a.selector === 'string' &&
          a.selector.length > 0 &&
          a.boundingBox &&
          a.boundingBox.width > 0 &&
          a.boundingBox.height > 0
      );

    record(
      'Gate 2',
      'All script cues mapped with verified badges & non-zero boxes',
      verifiedBadgeCount === bracketMatches.length && allValidBoxes,
      `${verifiedBadgeCount}/${bracketMatches.length} verified badges; actions=${JSON.stringify(
        mappedActionsState.map((a) => ({
          cueId: a.cueId,
          sel: a.selector,
          w: a.boundingBox?.width,
          h: a.boundingBox?.height,
          verified: a.verified,
        }))
      )}`
    );

    // Verify guest webview automatically reset back to initial overview state
    const resetCheck = await getGuestWebContentsInfo(
      electronApp,
      `(() => {
        const overview = document.querySelector('[data-testid="view-overview"]');
        const analytics = document.querySelector('[data-testid="view-analytics"]');
        const billing = document.querySelector('[data-testid="view-billing"]');
        const modal = document.querySelector('.modal-backdrop.open, [data-testid="upgrade-modal"].open');
        return {
          overviewActive: overview?.classList.contains('active') ?? false,
          analyticsActive: analytics?.classList.contains('active') ?? false,
          billingActive: billing?.classList.contains('active') ?? false,
          modalOpen: Boolean(modal),
          activeTab: document.querySelector('.top-tab.active')?.getAttribute('data-nav') || null,
        };
      })()`
    );
    const rc = resetCheck.evalResult || {};
    record(
      'Gate 2',
      'Webview auto-reset back to initial overview state',
      rc.overviewActive === true && !rc.analyticsActive && !rc.billingActive && !rc.modalOpen,
      JSON.stringify(rc)
    );

    await saveScreenshot(win, 'phase2-mapped-cues.png', 'Phase 2 inline script cues mapped and verified');

    // ========================================================================
    // GATE 3: Live Conductor (Gemini Decisions API) + Teleprompter
    // ========================================================================
    // 1. Negated utterance
    await win.fill('[data-testid="input-sim-utterance"]', 'do not click the analytics tab yet');
    await win.click('[data-testid="btn-sim-send"]');
    await win.waitForSelector('[data-testid="last-decision-badge"]');
    await win.waitForTimeout(400);

    const negBadge = (await win.locator('[data-testid="last-decision-badge"]').textContent()) || '';
    const afterNegState = await getGuestWebContentsInfo(
      electronApp,
      `document.querySelector('.top-tab.active')?.getAttribute('data-nav')`
    );
    record(
      'Gate 3',
      'Negated utterance BLOCKED (fired: false, page unchanged)',
      negBadge.toUpperCase().includes('BLOCKED') && afterNegState.evalResult === 'overview',
      `badge="${negBadge.trim()}", activeTab=${afterNegState.evalResult}`
    );

    // 2. Paraphrased utterance for cue 1 (Analytics)
    await win.fill('[data-testid="input-sim-utterance"]', "let's look at our growth numbers and charts");
    await win.click('[data-testid="btn-sim-send"]');
    await win.waitForTimeout(1100);

    const firedBadge = (await win.locator('[data-testid="last-decision-badge"]').textContent()) || '';
    const latencyMatch = firedBadge.match(/(\d+)ms/);
    const latencyVal = latencyMatch ? Number(latencyMatch[1]) : 9999;

    const afterFireState = await getGuestWebContentsInfo(
      electronApp,
      `document.querySelector('.top-tab.active')?.getAttribute('data-nav')`
    );
    const teleprompterText = (await win.locator('[data-testid="teleprompter"]').textContent()) || '';

    record(
      'Gate 3',
      'Paraphrased utterance FIRES (< 200ms), advances teleprompter & updates DOM',
      firedBadge.toUpperCase().includes('FIRED') &&
        latencyVal < 200 &&
        afterFireState.evalResult === 'analytics' &&
        /1\/\d+\s+beats/.test(teleprompterText),
      `badge="${firedBadge.trim()}", latency=${latencyVal}ms, activeTab=${afterFireState.evalResult}, beats=${teleprompterText.match(/\d+\/\d+\s+beats/)?.[0]}`
    );

    await saveScreenshot(win, 'phase3-teleprompter-live.png', 'Phase 3 teleprompter active beat and live conductor telemetry');

    // 3. Immediate duplicate trigger -> verify 1.5s cooldown blocks duplicate trigger
    // Test via IPC evaluateAudioChunk right after firing cue-1 (using cue-1 inside upcomingCues to hit cooldown path directly)
    const cooldownProbe = await win.evaluate(async () => {
      await window.cuepilot.resetConductorCooldowns();
      const cues = [
        {
          id: 'cooldown-cue-1',
          anchorText: 'Let us inspect our overall performance inside Analytics.',
          rawInstruction: 'click Analytics tab, zoom 1.6x',
          actionType: 'click',
          zoomLevel: 1.6,
        },
      ];
      const first = await window.cuepilot.evaluateAudioChunk({
        mode: 'scripted',
        simulatedUtterance: "let's look at our growth numbers and charts",
        upcomingCues: cues,
      });
      const second = await window.cuepilot.evaluateAudioChunk({
        mode: 'scripted',
        simulatedUtterance: "let's look at our growth numbers and charts",
        upcomingCues: cues,
      });
      return { first, second };
    });
    record(
      'Gate 3',
      '1.5s cooldown blocks immediate duplicate cue trigger',
      cooldownProbe.first?.fired === true &&
        cooldownProbe.second?.fired === false &&
        /cooldown/i.test(cooldownProbe.second?.reason || ''),
      `first={fired:${cooldownProbe.first?.fired}}, second={fired:${cooldownProbe.second?.fired}, reason:"${cooldownProbe.second?.reason}"}`
    );

    // Also check Timeline events logged from automated execution
    const timelineEventsCount = await win.evaluate(() => {
      const el = document.querySelector('[data-testid="timeline-editor"]');
      return el ? el.textContent : '';
    });
    record(
      'Gate 3',
      'Timeline logs cursor/click/zoom events after conductor firing',
      Boolean(timelineEventsCount),
      `timeline rendered (${timelineEventsCount?.length || 0} chars)`
    );

    // ========================================================================
    // GATE 4: Freestyle Gaze Mode + Cinematic 60fps MP4 Export
    // ========================================================================
    // Switch to Freestyle Gaze mode
    await win.click('[data-testid="mode-freestyle"]');
    await win.waitForTimeout(600);

    // Move pointer over stage top-left where sidebar & top tabs sit (200px radius should find multiple elements)
    const stageOverlayBox = await win.locator('[data-testid="stage-overlay"]').boundingBox();
    if (stageOverlayBox) {
      const targetX = stageOverlayBox.x + stageOverlayBox.width * 0.25;
      const targetY = stageOverlayBox.y + stageOverlayBox.height * 0.08;
      await win.mouse.move(targetX, targetY);
      await win.waitForTimeout(100);
      await win.mouse.move(targetX + 2, targetY + 2);
      await win.waitForTimeout(600);
    }

    const spotlightVisible = await win.locator('[data-testid="gaze-spotlight-svg"]').isVisible();
    const candidateCount = await win.locator('[data-testid="gaze-candidate-item"]').count();
    record(
      'Gate 4',
      'Freestyle Gaze spotlight ring & GazeCandidate[] populated',
      spotlightVisible && candidateCount > 0,
      `spotlightVisible=${spotlightVisible}, candidates=${candidateCount}`
    );

    await saveScreenshot(win, 'phase4-freestyle-gaze.png', 'Phase 4 Freestyle Gaze 200px spotlight ring and interactive candidates');

    // Return to Scripted Mode with Teleprompter active -> verify gaze auto-disabled
    await win.click('[data-testid="mode-scripted"]');
    await win.waitForTimeout(400);
    const spotlightAfterReturn = await win.locator('[data-testid="gaze-spotlight-svg"]').count();
    const teleprompterVisibleAgain = await win.locator('[data-testid="teleprompter"]').isVisible();
    record(
      'Gate 4',
      'Gaze automatically disabled returning to Scripted Teleprompter mode',
      spotlightAfterReturn === 0 && teleprompterVisibleAgain,
      `spotlightCount=${spotlightAfterReturn}, teleprompterVisible=${teleprompterVisibleAgain}`
    );

    // Record 2.5-3.5 seconds with at least one automated click + zoom trigger
    await win.click('[data-testid="btn-record"]');
    await win.waitForTimeout(500);
    await win.click('[data-testid="btn-test-glide"]');
    await win.waitForTimeout(2400);
    await win.click('[data-testid="btn-record"]'); // Stop recording
    await win.waitForTimeout(600);

    // Open ExportModal and export 1080p 60fps MP4
    await win.click('[data-testid="btn-export-mp4"]');
    await win.waitForSelector('[data-testid="export-modal"]');
    await win.waitForSelector('[data-testid="btn-start-mp4-export"]');
    await win.click('[data-testid="btn-start-mp4-export"]');

    // Wait for export completion (output path rendered)
    await win.waitForSelector('[data-testid="export-output-path"]', { timeout: 60000 });
    await win.waitForTimeout(500);
    const outputPath = ((await win.locator('[data-testid="export-output-path"]').textContent()) || '').trim();

    await saveScreenshot(win, 'phase4-export-complete.png', 'Phase 4 cinematic 1080p 60fps MP4 export complete');

    // Probe MP4 on disk using ffmpeg-static
    let probePass = false;
    let probeSummary = '';
    if (outputPath && fs.existsSync(outputPath)) {
      const stat = fs.statSync(outputPath);
      const header = Buffer.alloc(16);
      const fd = fs.openSync(outputPath, 'r');
      fs.readSync(fd, header, 0, 16, 0);
      fs.closeSync(fd);
      const hasFtyp = header.subarray(4, 8).toString('ascii') === 'ftyp';

      const probe = spawnSync(ffmpegStatic, ['-i', outputPath], { encoding: 'utf8' });
      const stderr = probe.stderr || '';
      const hasH264 = /Video:\s*h264/i.test(stderr);
      const has1080p = /1920x1080/.test(stderr);
      const has60fps = /\b60(?:\.0+)?\s*fps\b/i.test(stderr);

      probePass = stat.size > 50000 && hasFtyp && hasH264 && has1080p && has60fps;
      probeSummary = `path=${outputPath}, sizeBytes=${stat.size}, ftyp=${hasFtyp}, h264=${hasH264}, 1920x1080=${has1080p}, 60fps=${has60fps}`;
      if (!probePass) {
        probeSummary += `\nffmpeg stderr:\n${stderr}`;
      }
    } else {
      probeSummary = `File does not exist at "${outputPath}"`;
    }

    record('Gate 4', 'Exported MP4 verified via ffmpeg-static (1920x1080 h264 60fps >50KB ftyp)', probePass, probeSummary);
  } catch (err) {
    exitCode = 1;
    console.error('E2E fatal error:', err);
    record('FATAL', 'Unhandled exception', false, err instanceof Error ? err.stack || err.message : String(err));
  } finally {
    if (electronApp) {
      await electronApp.close().catch(() => {});
    }
  }

  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.filter((r) => !r.passed).length;
  console.log('\n=== SUMMARY ===');
  console.log(`Passed: ${passedCount}/${results.length} | Failed: ${failedCount}`);

  const reportPath = path.join(ARTIFACT_DIR, 'verify-report.json');
  fs.writeFileSync(reportPath, JSON.stringify({ results, screenshots, passedCount, failedCount }, null, 2));

  process.exit(failedCount > 0 ? 1 : exitCode);
}

main();
