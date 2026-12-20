/// <reference lib="webworker" />

interface InitMessage {
  type: 'init';
  wasmPath?: string;
  modelAssetPath?: string;
}

interface FrameMessage {
  type: 'frame';
  bitmap: ImageBitmap;
  timestampMs: number;
}

interface CloseMessage {
  type: 'close';
}

type WorkerRequest = InitMessage | FrameMessage | CloseMessage;

let landmarker: any = null;

const CDN_FACE_LANDMARKER_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

function resolveAssetUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  const origin = self.location?.origin;
  if (typeof origin === 'string' && origin.startsWith('http')) {
    const normalized = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
    return `${origin}${normalized}`;
  }
  return pathOrUrl;
}

async function isValidAssetAvailable(url: string): Promise<boolean> {
  const probe = await fetch(url, { method: 'HEAD' }).catch(() => null);
  if (!probe || !probe.ok) return false;
  const contentType = probe.headers?.get('content-type') || '';
  if (contentType.toLowerCase().includes('text/html')) return false;
  return true;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'init') {
    try {
      const wasmPath = resolveAssetUrl(msg.wasmPath || '/mediapipe/wasm');
      const localModelUrl = resolveAssetUrl(
        msg.modelAssetPath || '/mediapipe/face_landmarker.task'
      );

      let modelAssetPath = localModelUrl;
      const localAvailable = await isValidAssetAvailable(localModelUrl);
      if (!localAvailable) {
        modelAssetPath = CDN_FACE_LANDMARKER_URL;
      }

      const vision = await import('@mediapipe/tasks-vision');
      const fileset = await vision.FilesetResolver.forVisionTasks(wasmPath);
      landmarker = await vision.FaceLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath,
        },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: false,
        outputFacialTransformationMatrixes: false,
      });

      self.postMessage({ type: 'ready' });
    } catch (err: any) {
      self.postMessage({
        type: 'error',
        error: err?.message || String(err),
      });
    }
    return;
  }

  if (msg.type === 'frame') {
    if (!landmarker) {
      try {
        msg.bitmap?.close?.();
      } catch {
        // ignore
      }
      return;
    }

    try {
      const result = landmarker.detectForVideo(msg.bitmap, msg.timestampMs);
      const landmarks = result?.faceLandmarks?.[0] ?? null;
      self.postMessage({
        type: 'landmarks',
        landmarks,
        timestampMs: msg.timestampMs,
      });
    } catch (err: any) {
      self.postMessage({
        type: 'error',
        error: err?.message || String(err),
      });
    } finally {
      try {
        msg.bitmap?.close?.();
      } catch {
        // ignore
      }
    }
    return;
  }

  if (msg.type === 'close') {
    try {
      landmarker?.close?.();
    } catch {
      // ignore
    }
    landmarker = null;
    self.close();
  }
};
