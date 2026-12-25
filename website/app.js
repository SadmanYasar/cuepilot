const params = new URLSearchParams(window.location.search);
const isScreenshotMode = params.get('screenshot') === '1';
const forcedProgress = params.has('p') ? Math.max(0, Math.min(1, Number(params.get('p')))) : null;
const reducedMotion =
  params.get('reducedMotion') === '1' ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isCoarsePointer = window.matchMedia('(pointer: coarse)').matches;

const loader = document.getElementById('stage-loader');
const cornerNav = document.getElementById('corner-nav');
const scenes = Array.from(document.querySelectorAll('.scene'));
const coverTitle = document.getElementById('cover-title');
const heroOsLabel = document.getElementById('hero-os-label');

// Detect visitor OS for friction-free primary download CTA
function detectOsLabel() {
  const ua = navigator.userAgent || '';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Download for macOS';
  if (/Windows/i.test(ua)) return 'Download for Windows';
  if (/Linux/i.test(ua)) return 'Download for Linux';
  return 'Download Free';
}
if (heroOsLabel) {
  heroOsLabel.textContent = detectOsLabel();
}

// Smooth pointer parallax state
let ptrX = 0;
let ptrY = 0;
let smoothPtrX = 0;
let smoothPtrY = 0;

if (!reducedMotion && !isCoarsePointer) {
  window.addEventListener(
    'pointermove',
    (e) => {
      ptrX = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
      ptrY = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
    },
    { passive: true },
  );
}

// Scene progress windows [enterStart, fullStart, fullEnd, exitEnd]
const SCENE_WINDOWS = [
  [0.0, 0.0, 0.14, 0.24],   // Scene 1: Cover
  [0.16, 0.24, 0.38, 0.48], // Scene 2: Write & Map
  [0.40, 0.48, 0.62, 0.72], // Scene 3: Speak & Direct
  [0.64, 0.72, 0.84, 0.92], // Scene 4: Cinematic Export
  [0.84, 0.91, 1.0, 1.0],   // Scene 5: Finale & Download
];

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function computeProgress() {
  if (forcedProgress !== null) return forcedProgress;
  const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
  return clamp01(window.scrollY / maxScroll);
}

function render(p) {
  // Reveal minimal top corner header after scrolling past opening cover frame
  const showNav = p > 0.04;
  if (cornerNav) {
    cornerNav.classList.toggle('is-visible', showNav);
    if (showNav) {
      cornerNav.removeAttribute('inert');
    } else {
      cornerNav.setAttribute('inert', '');
    }
  }

  // Smooth opposing pointer parallax offset
  smoothPtrX += (ptrX - smoothPtrX) * 0.08;
  smoothPtrY += (ptrY - smoothPtrY) * 0.08;

  scenes.forEach((scene, idx) => {
    const [enterStart, fullStart, fullEnd, exitEnd] = SCENE_WINDOWS[idx];
    let opacity = 0;

    if (idx === 0) {
      if (p <= fullEnd) opacity = 1;
      else if (p < exitEnd) opacity = 1 - (p - fullEnd) / (exitEnd - fullEnd);
      else opacity = 0;
    } else if (idx === scenes.length - 1) {
      if (p <= enterStart) opacity = 0;
      else if (p < fullStart) opacity = (p - enterStart) / (fullStart - enterStart);
      else opacity = 1;
    } else {
      if (p <= enterStart || p >= exitEnd) opacity = 0;
      else if (p < fullStart) opacity = (p - enterStart) / (fullStart - enterStart);
      else if (p <= fullEnd) opacity = 1;
      else opacity = 1 - (p - fullEnd) / (exitEnd - fullEnd);
    }

    const visible = opacity > 0.002;
    scene.style.visibility = visible ? 'visible' : 'hidden';
    scene.style.opacity = visible ? opacity.toFixed(4) : '0';
    scene.style.pointerEvents = visible && opacity > 0.5 ? 'auto' : 'none';

    if (!visible) return;

    // Normalized local progress across this scene's lifetime
    const localSpan = Math.max(0.01, exitEnd - enterStart);
    const localT = clamp01((p - enterStart) / localSpan);

    const layers = scene.querySelectorAll('.layer');
    layers.forEach((layer) => {
      if (reducedMotion) {
        layer.style.transform = 'translate3d(0px, 0px, 0px)';
        return;
      }
      const speedY = Number(layer.dataset.speedY || -0.1);
      const ptrFactor = Number(layer.dataset.ptr || 0);
      const ty = (localT - 0.5) * speedY * window.innerHeight * 0.9;
      const px = smoothPtrX * ptrFactor * window.innerWidth;
      const py = smoothPtrY * ptrFactor * window.innerHeight;
      layer.style.transform = `translate3d(${px.toFixed(2)}px, ${(ty + py).toFixed(2)}px, 0px)`;
    });

    if (idx === 0 && coverTitle) {
      if (reducedMotion) {
        coverTitle.style.transform = 'none';
        coverTitle.style.opacity = '1';
      } else {
        const drift = localT * -110;
        const fade = clamp01(1 - localT * 1.15);
        coverTitle.style.transform = `translate3d(0px, ${drift.toFixed(2)}px, 0px)`;
        coverTitle.style.opacity = fade.toFixed(3);
      }
    }

    const copy = scene.querySelector('.copy-pocket, .finale-pocket');
    if (copy && !reducedMotion) {
      const enterEased = easeOutCubic(clamp01((p - enterStart) / Math.max(0.01, fullStart - enterStart)));
      const yOffset = (1 - enterEased) * 28;
      copy.style.transform = copy.classList.contains('copy-left') || copy.classList.contains('copy-right')
        ? `translate3d(0px, calc(-50% + ${yOffset.toFixed(1)}px), 0px)`
        : `translate3d(0px, ${yOffset.toFixed(1)}px, 0px)`;
    }
  });
}

let rafId = 0;
function loop() {
  render(computeProgress());
  if (!isScreenshotMode && !reducedMotion) {
    rafId = window.requestAnimationFrame(loop);
  }
}

// Smooth return to top from corner wordmark
document.getElementById('nav-brand')?.addEventListener('click', (e) => {
  e.preventDefault();
  window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
});

// Native <dialog> wiring
document.querySelectorAll('[data-open-dialog]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const id = btn.getAttribute('data-open-dialog');
    const dialog = id ? document.getElementById(id) : null;
    if (dialog && typeof dialog.showModal === 'function') {
      dialog.showModal();
    }
  });
});

document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const dialog = btn.closest('dialog');
    if (dialog) dialog.close();
  });
});

document.querySelectorAll('dialog').forEach((dialog) => {
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
});

// One-click copy for unsigned macOS Gatekeeper command
const copyBtn = document.getElementById('copy-xattr-btn');
copyBtn?.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText('xattr -cr /Applications/CuePilot.app');
    copyBtn.textContent = 'Copied!';
    setTimeout(() => {
      copyBtn.textContent = 'Copy command';
    }, 1800);
  } catch {
    copyBtn.textContent = 'Copy manually';
  }
});

// Boot gating strictly on Beat-0 image completion
function finishBoot() {
  if (loader) {
    if (isScreenshotMode) {
      loader.style.display = 'none';
    } else {
      loader.classList.add('is-ready');
    }
  }
  render(computeProgress());
  if (isScreenshotMode) {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document.body.id = 'screenshot-ready';
      });
    });
  } else if (reducedMotion) {
    window.addEventListener('scroll', () => render(computeProgress()), { passive: true });
  } else {
    rafId = window.requestAnimationFrame(loop);
  }
}

const heroImgs = Array.from(document.querySelectorAll('.scene-1 img'));
let pending = heroImgs.length;
const markDone = () => {
  pending -= 1;
  if (pending <= 0) finishBoot();
};
if (pending === 0) {
  finishBoot();
} else {
  heroImgs.forEach((img) => {
    if (img.complete) markDone();
    else {
      img.addEventListener('load', markDone, { once: true });
      img.addEventListener('error', markDone, { once: true });
    }
  });
  setTimeout(finishBoot, 2200);
}
