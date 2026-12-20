import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';

const projectRoot = process.cwd();
const wasmSrc = path.join(projectRoot, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const wasmDest = path.join(projectRoot, 'public', 'mediapipe', 'wasm');
const modelDest = path.join(projectRoot, 'public', 'mediapipe', 'face_landmarker.task');

const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

function copyWasm() {
  if (!fs.existsSync(wasmSrc)) {
    console.warn(`[fetch-mediapipe] WASM source not found at ${wasmSrc} — skipping copy.`);
    return;
  }
  fs.mkdirSync(wasmDest, { recursive: true });
  const entries = fs.readdirSync(wasmSrc);
  for (const entry of entries) {
    const from = path.join(wasmSrc, entry);
    const to = path.join(wasmDest, entry);
    if (fs.statSync(from).isFile()) {
      fs.copyFileSync(from, to);
    }
  }
  console.log(`[fetch-mediapipe] Copied ${entries.length} WASM files to ${wasmDest}`);
}

function downloadFile(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) {
      reject(new Error('Too many redirects'));
      return;
    }
    const req = https.get(url, { timeout: 15000 }, (res) => {
      if (
        res.statusCode &&
        res.statusCode >= 300 &&
        res.statusCode < 400 &&
        res.headers.location
      ) {
        res.resume();
        downloadFile(res.headers.location, dest, redirects + 1).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const file = fs.createWriteStream(dest);
      res.pipe(file);
      file.on('finish', () => {
        file.close(() => resolve());
      });
      file.on('error', (err) => {
        fs.unlink(dest, () => {});
        reject(err);
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error('Request timed out'));
    });
    req.on('error', reject);
  });
}

async function main() {
  copyWasm();

  if (fs.existsSync(modelDest) && fs.statSync(modelDest).size > 100_000) {
    console.log(`[fetch-mediapipe] face_landmarker.task already present at ${modelDest}`);
    return;
  }

  try {
    console.log(`[fetch-mediapipe] Downloading face_landmarker.task...`);
    await downloadFile(MODEL_URL, modelDest);
    const size = fs.statSync(modelDest).size;
    console.log(`[fetch-mediapipe] Downloaded face_landmarker.task (${(size / 1e6).toFixed(2)} MB)`);
  } catch (err) {
    console.warn(
      `[fetch-mediapipe] Warning: could not download face_landmarker.task (${err?.message || err}). ` +
        `Gaze tracking will use simulated pointer fallback when offline.`
    );
  }
}

main().catch((err) => {
  console.warn(`[fetch-mediapipe] Non-fatal error: ${err?.message || err}`);
  process.exit(0);
});
