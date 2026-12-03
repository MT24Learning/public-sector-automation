/* Demo mode (open with ?demo): an in-memory work folder with the example settings. Nothing is written to disk. */
(() => {
  if (!new URLSearchParams(location.search).has('demo')) return;
  class MemFile {
    constructor(name) { this.kind = "file"; this.name = name; this.blob = null; }
    async createWritable() { const parts = []; return { write: async (d) => { parts.push(d); }, close: async () => { this.blob = new Blob(parts); } }; }
    async getFile() { if (!this.blob) throw new DOMException("Not found", "NotFoundError"); return new File([this.blob], this.name); }
  }
  class MemDir {
    constructor(name) { this.kind = "directory"; this.name = name; this.items = new Map(); }
    async getDirectoryHandle(n, { create = false } = {}) { let x = this.items.get(n); if (!x) { if (!create) throw new DOMException("Not found", "NotFoundError"); x = new MemDir(n); this.items.set(n, x); } return x; }
    async getFileHandle(n, { create = false } = {}) { let x = this.items.get(n); if (!x) { if (!create) throw new DOMException("Not found", "NotFoundError"); x = new MemFile(n); this.items.set(n, x); } return x; }
    async *entries() { yield* this.items; }
    async queryPermission() { return "granted"; }
    async requestPermission() { return "granted"; }
  }
  function banner(extra) {
    const b = document.createElement("div");
    b.setAttribute("role", "status");
    b.style.cssText = "position:fixed;inset-inline:0;bottom:16px;margin:auto;width:max-content;max-width:calc(100vw - 32px);display:flex;gap:12px;align-items:center;padding:10px 16px;border-radius:12px;background:#3f2a78;color:#fff;font:500 14px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(30,20,60,.25);z-index:50;direction:ltr";
    b.innerHTML = "<span>Demo mode: fictitious data, kept in this tab only. Nothing is saved to your computer.</span>" + (extra || "");
    document.body.appendChild(b);
    return b;
  }
  setTimeout(async () => {
    const root = new MemDir('Demo');
    const data = await root.getDirectoryHandle('_data', { create: true });
    const w = await (await data.getFileHandle('settings.json', { create: true })).createWritable();
    await w.write(new Blob([JSON.stringify(EXAMPLE_SETTINGS)])); await w.close();
    Object.assign(App.state, { dir: root, dirName: 'Demo (in memory)', perm: 'granted' });
    await App.load();
    banner();
  }, 0);
})();
