import { app, dialog, shell } from 'electron';

export interface UpdateCheckResult {
  updateAvailable: boolean;
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
  error?: string;
}

const DEFAULT_GITHUB_REPO = process.env.CUEPILOT_GITHUB_REPO || 'SadmanYasar/cuepilot';

function parseSemver(version: string): [number, number, number] {
  const clean = version.trim().replace(/^v/i, '').split('-')[0];
  const [maj = 0, min = 0, pat = 0] = clean.split('.').map((n) => Number.parseInt(n, 10) || 0);
  return [maj, min, pat];
}

export function isNewerVersion(latest: string, current: string): boolean {
  const [lMaj, lMin, lPat] = parseSemver(latest);
  const [cMaj, cMin, cPat] = parseSemver(current);
  if (lMaj !== cMaj) return lMaj > cMaj;
  if (lMin !== cMin) return lMin > cMin;
  return lPat > cPat;
}

/**
 * Checks GitHub Releases for a newer CuePilot release.
 * Works cleanly for both signed and unsigned open-source macOS/Windows/Linux builds
 * without requiring Squirrel.Mac code signatures.
 */
export async function checkForUpdates(opts?: {
  silent?: boolean;
  repo?: string;
}): Promise<UpdateCheckResult> {
  const silent = opts?.silent ?? false;
  const repo = (opts?.repo || DEFAULT_GITHUB_REPO).trim();
  const currentVersion = app.getVersion();

  // When packaged on Windows/Linux (or signed macOS), prefer electron-updater for real in-app downloads
  if (app.isPackaged) {
    try {
      const { autoUpdater } = await import('electron-updater');
      autoUpdater.autoDownload = false;
      const result = await autoUpdater.checkForUpdates();
      const latestVersion = result?.updateInfo?.version;
      if (latestVersion && isNewerVersion(latestVersion, currentVersion)) {
        const choice = await dialog.showMessageBox({
          type: 'info',
          title: 'Update Available',
          message: `CuePilot v${latestVersion} is ready to download`,
          detail: `You are running v${currentVersion}. Download and install automatically?`,
          buttons: ['Download & Install', 'Later'],
          defaultId: 0,
          cancelId: 1,
        });
        if (choice.response === 0) {
          await autoUpdater.downloadUpdate();
          autoUpdater.quitAndInstall();
        }
        return { updateAvailable: true, currentVersion, latestVersion };
      }
    } catch {
      // Fall back cleanly to GitHub Releases API check below (e.g. unsigned macOS builds)
    }
  }

  if (!repo || !repo.includes('/')) {
    if (!silent) {
      await dialog.showMessageBox({
        type: 'info',
        title: 'CuePilot Updates',
        message: `You are running CuePilot v${currentVersion}.`,
        detail:
          'Configure CUEPILOT_GITHUB_REPO (e.g. "yourname/cuepilot") to enable automatic GitHub Releases update checks.',
        buttons: ['OK'],
      });
    }
    return { updateAvailable: false, currentVersion };
  }

  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `CuePilot/${currentVersion}`,
      },
    });

    if (!res.ok) {
      throw new Error(`GitHub Releases API returned HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      tag_name?: string;
      html_url?: string;
      name?: string;
    };
    const latestTag = data.tag_name || '';
    const latestVersion = latestTag.replace(/^v/i, '');
    const releaseUrl = data.html_url || `https://github.com/${repo}/releases/latest`;

    if (latestVersion && isNewerVersion(latestVersion, currentVersion)) {
      const choice = await dialog.showMessageBox({
        type: 'info',
        title: 'Update Available',
        message: `CuePilot v${latestVersion} is available`,
        detail: `You are currently running v${currentVersion}. Would you like to open the download page?`,
        buttons: ['Download Update', 'Later'],
        defaultId: 0,
        cancelId: 1,
      });
      if (choice.response === 0) {
        await shell.openExternal(releaseUrl);
      }
      return {
        updateAvailable: true,
        currentVersion,
        latestVersion,
        releaseUrl,
      };
    }

    if (!silent) {
      await dialog.showMessageBox({
        type: 'info',
        title: 'You’re Up to Date',
        message: `CuePilot v${currentVersion} is the latest version.`,
        buttons: ['OK'],
      });
    }

    return {
      updateAvailable: false,
      currentVersion,
      latestVersion: latestVersion || currentVersion,
      releaseUrl,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!silent) {
      await dialog.showMessageBox({
        type: 'warning',
        title: 'Update Check Failed',
        message: 'Could not check for updates right now.',
        detail: msg,
        buttons: ['OK'],
      });
    }
    return { updateAvailable: false, currentVersion, error: msg };
  }
}
