'use strict';

const os = require('node:os');
const path = require('node:path');

function supportsNativeFrost(platform = process.platform, release = os.release()) {
  const [major, , build] = String(release).split('.').map(Number);
  return platform === 'win32' && major >= 10 && build >= 22621;
}

function normalizeArea(value) {
  if (!value || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(value[key])) || value.width <= 0 || value.height <= 0) return null;
  const clamp = (number, min, max) => Math.max(min, Math.min(max, Math.round(number)));
  return { x: clamp(value.x, -100000, 100000), y: clamp(value.y, -100000, 100000), width: clamp(value.width, 64, 8192), height: clamp(value.height, 64, 8192) };
}

// Call after app readiness. setArea receives screen DIP coordinates, already
// clipped to the desired display by the main process. No UI-window methods are
// used to hide or focus the owner; only its temporary native ownership changes.
function createNativeFrost({ BrowserWindow, owner, supported = supportsNativeFrost(), onFailure } = {}) {
  const capability = supported === true;
  let glass = null;
  let area = null;
  let preparing = null;
  let ready = false;
  let failed = false;
  let disposed = false;
  let parented = false;
  let previousParent = null;
  let revision = 0;
  let opacity = 0;
  let animation = null;
  const alive = window => window && !window.isDestroyed();
  const usable = () => capability && !failed && !disposed && alive(owner);

  function cancelFade() {
    if (!animation) return;
    clearInterval(animation.timer);
    const resolve = animation.resolve;
    animation = null;
    resolve(false);
  }
  function detach() {
    if (!parented) return;
    if (alive(owner) && (!owner.getParentWindow || owner.getParentWindow() === glass)) owner.setParentWindow(alive(previousParent) ? previousParent : null);
    parented = false;
    previousParent = null;
  }
  function releaseWindow() {
    // Detach first: destroying or hiding a native owner must not affect the UI.
    try { detach(); } catch { return; }
    const window = glass;glass = null;ready = false;
    if (alive(window)) { try { window.destroy(); } catch { } }
  }
  function fail(error) {
    if (failed || disposed) return false;
    failed = true;revision++;cancelFade();releaseWindow();
    if (typeof onFailure === 'function') { try { onFailure(error instanceof Error ? error : new Error('原生毛玻璃不可用。')); } catch { } }
    return false;
  }
  function setOpacity(value) {
    glass.setOpacity(value);opacity = value;
  }
  function fadeTo(target, duration, expectedRevision, complete) {
    cancelFade();
    const milliseconds = Number.isFinite(duration) ? Math.max(0, Math.min(1000, duration)) : 180;
    if (!milliseconds) {
      try { setOpacity(target);complete?.();return Promise.resolve(true); } catch (error) { fail(error);return Promise.resolve(false); }
    }
    const from = opacity, started = Date.now();
    return new Promise(resolve => {
      const state = { resolve, timer: null };
      animation = state;
      state.timer = setInterval(() => {
        if (!usable() || expectedRevision !== revision || !alive(glass)) { cancelFade();return; }
        const progress = Math.min(1, (Date.now() - started) / milliseconds);
        try {
          setOpacity(from + (target - from) * progress);
          if (progress === 1) {
            clearInterval(state.timer);animation = null;complete?.();resolve(true);
          }
        } catch (error) { clearInterval(state.timer);animation = null;resolve(false);fail(error); }
      }, 16);
    });
  }

  function prepare() {
    if (!usable()) return Promise.resolve(false);
    if (ready && alive(glass)) return Promise.resolve(true);
    if (preparing) return preparing;
    preparing = (async () => {
      try {
        glass = new BrowserWindow({
          ...(area || { x: 0, y: 0, width: 64, height: 64 }),
          title: 'Corner Launcher Native Frost', frame: false, transparent: true,
          backgroundColor: '#00000000', backgroundMaterial: 'acrylic',
          focusable: false, skipTaskbar: true, hasShadow: false, resizable: false,
          movable: false, minimizable: false, maximizable: false, fullscreenable: false,
          show: false, webPreferences: { nodeIntegration: false, contextIsolation: true,
            sandbox: true, webSecurity: true, javascript: false, devTools: false,
            spellcheck: false, webgl: false, backgroundThrottling: true }
        });
        const window = glass;
        window.setMenu(null);
        window.setIgnoreMouseEvents(true, { forward: true });
        window.setBackgroundMaterial('acrylic');
        window.setBounds(area || { x: 0, y: 0, width: 64, height: 64 });
        setOpacity(0);
        window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        window.webContents.on('will-navigate', event => event.preventDefault());
        window.webContents.on('render-process-gone', () => fail(new Error('原生毛玻璃窗口已停止响应。')));
        window.on('close', event => { if (!disposed && !failed) { event.preventDefault();fail(new Error('原生毛玻璃窗口已关闭。')); } });
        window.on('closed', () => { if (!disposed && !failed) fail(new Error('原生毛玻璃窗口不可用。')); });
        await window.loadFile(path.join(__dirname, 'native-frost.html'));
        if (!usable() || glass !== window || !alive(window)) return false;
        ready = true;return true;
      } catch (error) { return fail(error); }
      finally { preparing = null; }
    })();
    return preparing;
  }

  function setArea(value) {
    const bounds = normalizeArea(value);
    if (!bounds || !usable()) return false;
    area = bounds;
    if (alive(glass)) { try { glass.setBounds(bounds); } catch (error) { return fail(error); } }
    return true;
  }
  async function show({ duration = 180 } = {}) {
    if (!usable() || !area) return false;
    const expectedRevision = ++revision;cancelFade();
    if (!await prepare() || revision !== expectedRevision || !usable()) return false;
    try {
      glass.setBounds(area);
      glass.setAlwaysOnTop(owner.isAlwaysOnTop?.() === true, 'floating');
      if (!parented) {
        previousParent = owner.getParentWindow?.() || null;
        owner.setParentWindow(glass);parented = true;
      }
      glass.showInactive();
      return fadeTo(1, duration, expectedRevision);
    } catch (error) { return fail(error); }
  }
  function hide({ duration = 160 } = {}) {
    const expectedRevision = ++revision;cancelFade();
    if (!alive(glass)) return Promise.resolve(false);
    // A zero-duration hide performs detach/hide synchronously before returning.
    return fadeTo(0, duration, expectedRevision, () => { detach();glass.hide(); });
  }
  function destroy() {
    if (disposed) return;
    disposed = true;revision++;cancelFade();
    owner?.removeListener?.('closed', destroy);
    releaseWindow();
  }
  owner?.once?.('closed', destroy);
  return { supported: capability, get available() { return ready && usable(); }, get failed() { return failed; }, prepare, setArea, show, hide, destroy };
}

module.exports = { createNativeFrost, supportsNativeFrost, normalizeArea };
