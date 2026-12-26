// Schreibt eine Videodatei stückweise in den App-Speicher (OPFS), ohne sie ganz in den RAM zu laden.
const CHUNK = 8 * 1024 * 1024;

self.onmessage = async ({ data: { file, name } }) => {
  let access;
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('videos', { create: true });
    const handle = await dir.getFileHandle(name, { create: true });
    access = await handle.createSyncAccessHandle();
    await access.truncate(0);
    let pos = 0;
    while (pos < file.size) {
      const bytes = new Uint8Array(await file.slice(pos, pos + CHUNK).arrayBuffer());
      if (!bytes.byteLength) throw new Error('Die Datei konnte nicht gelesen werden.');
      const written = access.write(bytes, { at: pos });
      if (written !== bytes.byteLength) throw new DOMException('', 'QuotaExceededError');
      pos += written;
      self.postMessage({ progress: pos });
    }
    await access.flush();
    await access.close();
    access = null;
    self.postMessage({ done: true });
  } catch (e) {
    try { await access?.close(); } catch { /* schon geschlossen */ }
    self.postMessage({
      error: e?.name === 'QuotaExceededError' ? 'Nicht genug freier Speicherplatz.' : (e?.message || String(e)),
    });
  }
};
