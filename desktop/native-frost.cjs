'use strict';
const os = require('node:os');
const BAND_COUNT = 15;
const FEATHER_DIP = 40;

function supportsNativeFrost(platform = process.platform, release = os.release()) {
  const [major, , build] = String(release).split('.').map(Number);
  return platform === 'win32' && major >= 10 && build >= 22621;
}
function normalizeArea(value) {
  if (!value || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(value[key])) || value.width <= 0 || value.height <= 0) return null;
  const clamp = (number, min, max) => Math.max(min, Math.min(max, Math.round(number)));
  return { x: clamp(value.x, -100000, 100000), y: clamp(value.y, -100000, 100000), width: clamp(value.width, 64, 8192), height: clamp(value.height, 64, 8192), scaleFactor: Number.isFinite(value.scaleFactor) && value.scaleFactor > 0 && value.scaleFactor <= 8 ? value.scaleFactor : 1 };
}
// Both setBounds and setShape take DIP; Chromium scales the region for HWND DPI.
// Shared integer DIP boundaries partition the panel. Only right/bottom soften.
function buildFrostLayers({ width, height }) {
  const dipWidth = Math.max(1, Math.round(width));
  const dipHeight = Math.max(1, Math.round(height));
  const featherX = Math.min(dipWidth - 1, FEATHER_DIP);
  const featherY = Math.min(dipHeight - 1, FEATHER_DIP);
  const coreWidth = dipWidth - featherX, coreHeight = dipHeight - featherY;
  const result = [{ alpha: 1, shape: [{ x: 0, y: 0, width: coreWidth, height: coreHeight }] }];
  for (let index = 0; index < BAND_COUNT; index++) {
    const innerWidth = coreWidth + Math.round(featherX * index / BAND_COUNT);
    const innerHeight = coreHeight + Math.round(featherY * index / BAND_COUNT);
    const outerWidth = coreWidth + Math.round(featherX * (index + 1) / BAND_COUNT);
    const outerHeight = coreHeight + Math.round(featherY * (index + 1) / BAND_COUNT);
    const t = (index + 0.5) / BAND_COUNT;
    const alpha = Math.round((1 - t * t * (3 - 2 * t)) * 255) / 255;
    const shape = [
      { x: innerWidth, y: 0, width: outerWidth - innerWidth, height: outerHeight },
      { x: 0, y: innerHeight, width: innerWidth, height: outerHeight - innerHeight }
    ].filter(rect => rect.width > 0 && rect.height > 0);
    result.push({ alpha, shape });
  }
  return result;
}
function createNativeFrost({ BaseWindow, owner, supported = supportsNativeFrost(), onFailure } = {}) {
  const capability = supported === true, layers = [];
  let area = null, geometryKey = '', shapeKey = '', preparing = null;
  let ready = false, failed = false, disposed = false, visible = false;
  let parented = false, previousParent = null, revision = 0, opacity = 0, animation = null, topmost = null;
  const alive = window => window && !window.isDestroyed();
  const usable = () => capability && !failed && !disposed && alive(owner);
  const boundsOf = value => ({ x: value.x, y: value.y, width: value.width, height: value.height });
  const currentArea = () => area || { x: 0, y: 0, width: 64, height: 64, scaleFactor: 1 };
  function cancelFade() {
    if (!animation) return;
    clearInterval(animation.timer);
    const resolve = animation.resolve;animation = null;resolve(false);
  }
  function detach() {
    if (!parented) return;
    if (alive(owner) && (!owner.getParentWindow || owner.getParentWindow() === layers.at(-1)?.window)) owner.setParentWindow(alive(previousParent) ? previousParent : null);
    parented = false;previousParent = null;
  }
  function releaseWindows() {
    // UI must detach before its native owner chain is hidden or destroyed.
    try { detach(); } catch { return; }
    const releasing = layers.splice(0).reverse();ready = false;visible = false;
    for (const layer of releasing) if (alive(layer.window)) { try { layer.window.destroy(); } catch { } }
  }
  function fail(error) {
    if (failed || disposed) return false;
    failed = true;revision++;cancelFade();releaseWindows();
    if (typeof onFailure === 'function') { try { onFailure(error instanceof Error ? error : new Error('原生磨砂不可用。')); } catch { } }
    return false;
  }
  function setOpacity(value) {
    for (const layer of layers) {
      const alpha = Math.round(Math.max(0, Math.min(1, value)) * layer.alpha * 255);
      if (alpha !== layer.lastAlpha) { layer.window.setOpacity(alpha / 255);layer.lastAlpha = alpha; }
    }
    opacity = value;
  }
  function hideLayers() {
    detach();
    for (let index = layers.length - 1; index >= 0; index--) layers[index].window.hide();
    visible = false;
  }
  function fadeTo(target, duration, expectedRevision, complete) {
    cancelFade();
    const milliseconds = Number.isFinite(duration) ? Math.max(0, Math.min(1000, duration)) : 180;
    if (!milliseconds) {
      try { setOpacity(target);complete?.();return Promise.resolve(true); } catch (error) { fail(error);return Promise.resolve(false); }
    }
    const from = opacity, started = Date.now();
    return new Promise(resolve => {
      const state = { resolve, timer: null };animation = state;
      state.timer = setInterval(() => {
        if (!usable() || expectedRevision !== revision) { cancelFade();return; }
        const progress = Math.min(1, (Date.now() - started) / milliseconds);
        try {
          setOpacity(from + (target - from) * progress);
          if (progress === 1) { clearInterval(state.timer);animation = null;complete?.();resolve(true); }
        } catch (error) { clearInterval(state.timer);animation = null;resolve(false);fail(error); }
      }, 16);
    });
  }
  function prepare() {
    if (!usable()) return Promise.resolve(false);
    if (ready) return Promise.resolve(true);
    if (preparing) return preparing;
    preparing = (async () => {
      try {
        for (let index = 0; index <= BAND_COUNT; index++) {
          if (!usable()) return false;
          const bounds = currentArea(), plan = buildFrostLayers(bounds)[index];
          const window = new BaseWindow({ ...boundsOf(bounds), title: 'Corner Launcher Native Frost',
            frame: false, transparent: true, backgroundColor: '#00000000', backgroundMaterial: 'acrylic',
            focusable: false, skipTaskbar: true, hasShadow: false, resizable: false, movable: false,
            minimizable: false, maximizable: false, fullscreenable: false, show: false });
          const layer = { window, alpha: plan.alpha, lastAlpha: 0 };layers.push(layer);
          window.setMenu(null);window.setIgnoreMouseEvents(true, { forward: true });
          window.setBackgroundMaterial('acrylic');window.setBounds(boundsOf(bounds));
          window.setShape(plan.shape);window.setOpacity(0);
          if (index) window.setParentWindow(layers[index - 1].window);
          window.on('close', event => { if (!disposed && !failed) { event.preventDefault();fail(new Error('原生磨砂窗口已关闭。')); } });
          window.on('closed', () => { if (!disposed && !failed) fail(new Error('原生磨砂窗口不可用。')); });
          // Yield after each pair, rather than create sixteen HWNDs in one turn.
          if (index % 2 === 1) await new Promise(resolve => setImmediate(resolve));
        }
        if (!usable()) return false;
        ready = true;return true;
      } catch (error) { return fail(error); }
      finally { preparing = null; }
    })();
    return preparing;
  }
  function setArea(value) {
    const bounds = normalizeArea(value);
    if (!bounds || !usable()) return false;
    const nextKey = [bounds.x, bounds.y, bounds.width, bounds.height, bounds.scaleFactor].join('|');
    if (nextKey === geometryKey) return true;
    const nextShapeKey = [bounds.width, bounds.height, bounds.scaleFactor].join('|');
    const shapeChanged = nextShapeKey !== shapeKey, plans = shapeChanged ? buildFrostLayers(bounds) : null;
    area = bounds;geometryKey = nextKey;shapeKey = nextShapeKey;
    try {
      for (let index = 0; index < layers.length; index++) {
        layers[index].window.setBounds(boundsOf(bounds));
        if (shapeChanged) layers[index].window.setShape(plans[index].shape);
      }
      return true;
    } catch (error) { return fail(error); }
  }
  function showPrepared(duration, expectedRevision) {
    if (!usable() || !ready || revision !== expectedRevision) return Promise.resolve(false);
    try {
      const requestedTopmost = owner.isAlwaysOnTop?.() === true;
      if (topmost !== requestedTopmost) { layers[0].window.setAlwaysOnTop(requestedTopmost, 'floating');topmost = requestedTopmost; }
      if (!parented) { previousParent = owner.getParentWindow?.() || null;owner.setParentWindow(layers.at(-1).window);parented = true; }
      if (!visible) { for (const layer of layers) layer.window.showInactive();visible = true; }
      return fadeTo(1, duration, expectedRevision);
    } catch (error) { fail(error);return Promise.resolve(false); }
  }
  function show({ duration = 180 } = {}) {
    if (!usable() || !area) return Promise.resolve(false);
    const expectedRevision = ++revision;cancelFade();
    // Warm path performs no page load, geometry rebuild, or asynchronous prepare.
    return ready ? showPrepared(duration, expectedRevision) : prepare().then(success => success ? showPrepared(duration, expectedRevision) : false);
  }
  function hide({ duration = 160 } = {}) {
    const expectedRevision = ++revision;cancelFade();
    if (!layers.length) return Promise.resolve(false);
    return fadeTo(0, duration, expectedRevision, hideLayers);
  }
  function destroy() {
    if (disposed) return;
    disposed = true;revision++;cancelFade();owner?.removeListener?.('closed', destroy);releaseWindows();
  }
  owner?.once?.('closed', destroy);
  return { supported: capability, get available() { return ready && usable(); }, get failed() { return failed; }, prepare, setArea, show, hide, destroy };
}
module.exports = { createNativeFrost, supportsNativeFrost, normalizeArea, buildFrostLayers };
