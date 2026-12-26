// Videodateien: App-Speicher (OPFS), Abspielbarkeit prüfen, Vorschaubilder und Cover.

const MIME = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime',
  mkv: 'video/x-matroska', avi: 'video/x-msvideo', webm: 'video/webm',
};
export const extOf = name => (name.match(/\.([A-Za-z0-9]+)$/)?.[1] ?? '').toLowerCase();
export const looksLikeVideo = f =>
  !f.name.startsWith('.') && (f.type.startsWith('video/') || /\.(mp4|m4v|mov|mkv|avi|webm|wmv|flv|mpe?g|ts)$/i.test(f.name));

/** Gleiche Datei, aber mit eindeutigem Typ – sonst spielt Safari sie teils nicht ab. */
export const typed = (file, name) => file.slice(0, file.size, MIME[extOf(name)] ?? file.type ?? 'video/mp4');

// ---- App-Speicher ----

async function videoDir() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('videos', { create: true });
}

export async function listStored() {
  const out = new Map();
  const dir = await videoDir();
  for await (const [name, handle] of dir.entries()) {
    if (handle.kind === 'file') out.set(name, await handle.getFile());
  }
  return out;
}

export async function removeStored(name) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try { await (await videoDir()).removeEntry(name); return; } catch (e) {
      if (e.name === 'NotFoundError') return;
      await new Promise(r => setTimeout(r, 200));
    }
  }
}

export function copyIn(file, name, onProgress, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./copy-worker.js', import.meta.url));
    const stop = async error => {
      worker.terminate();
      signal?.removeEventListener('abort', abort);
      await removeStored(name);
      reject(error);
    };
    const abort = () => stop(new DOMException('Abgebrochen', 'AbortError'));
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    worker.onerror = e => stop(new Error(e.message || 'Kopieren fehlgeschlagen.'));
    worker.onmessage = async ({ data }) => {
      if (data.progress != null) return onProgress?.(data.progress);
      if (data.error) return stop(new Error(data.error));
      worker.terminate();
      signal?.removeEventListener('abort', abort);
      try {
        resolve(await (await (await videoDir()).getFileHandle(name)).getFile());
      } catch (e) { reject(e); }
    };
    worker.postMessage({ file, name });
  });
}

// ---- Prüfen und Vorschaubild ----

function waitFor(video, event, timeout) {
  return new Promise((resolve, reject) => {
    const done = ok => {
      clearTimeout(timer);
      video.removeEventListener(event, yes);
      video.removeEventListener('error', no);
      ok ? resolve() : reject(new Error(event));
    };
    const yes = () => done(true);
    const no = () => done(false);
    const timer = setTimeout(no, timeout);
    video.addEventListener(event, yes);
    video.addEventListener('error', no);
  });
}

function load(file, name, preload) {
  const video = document.createElement('video');
  const url = URL.createObjectURL(typed(file, name));
  video.muted = true;
  video.playsInline = true;
  video.preload = preload;
  video.style.cssText = 'position:fixed;left:-10px;top:-10px;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.append(video);
  video.src = url;
  video.load();
  return {
    video,
    dispose() {
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.remove();
      URL.revokeObjectURL(url);
    },
  };
}

export async function probe(file, name = file.name) {
  const { video, dispose } = load(file, name, 'metadata');
  try {
    if (video.readyState < 1) await waitFor(video, 'loadedmetadata', 20000);
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    return { ok: video.videoWidth > 0 && duration > 0, duration };
  } catch {
    return { ok: false, duration: 0 };
  } finally {
    dispose();
  }
}

function drawFrame(source, width, height, max) {
  const k = Math.min(1, max / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * k));
  canvas.height = Math.max(1, Math.round(height * k));
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const toJPEG = (canvas, quality) => new Promise(r => canvas.toBlob(r, 'image/jpeg', quality));

function isDark(canvas) {
  const tiny = drawFrame(canvas, canvas.width, canvas.height, 16);
  const data = tiny.getContext('2d').getImageData(0, 0, tiny.width, tiny.height).data;
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2];
  return sum / (data.length / 4) / 3 < 14;
}

export async function makeThumb(file, name, duration) {
  const { video, dispose } = load(file, name, 'auto');
  try {
    if (video.readyState < 1) await waitFor(video, 'loadedmetadata', 20000);
    // iOS dekodiert Bilder erst nach dem ersten (stummen) Abspielen.
    try { await video.play(); video.pause(); } catch { /* ohne Vorschau weiter */ }
    let canvas = null;
    for (const at of [0.1, 0.3, 0.55]) {
      const seeked = waitFor(video, 'seeked', 8000);
      video.currentTime = (duration || video.duration) * at;
      await seeked;
      await new Promise(r => setTimeout(r, 120));
      if (!video.videoWidth) return null;
      canvas = drawFrame(video, video.videoWidth, video.videoHeight, 640);
      if (!isDark(canvas)) break;
    }
    return canvas ? await toJPEG(canvas, 0.82) : null;
  } catch {
    return null;
  } finally {
    dispose();
  }
}

export async function scaleImage(file, max = 1400) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return await toJPEG(drawFrame(img, img.naturalWidth, img.naturalHeight, max), 0.86);
  } finally {
    URL.revokeObjectURL(url);
  }
}
