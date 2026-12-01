const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { existsSync } = require('node:fs');
const path = require('node:path');
const modulePath = path.join(__dirname, '../desktop/native-frost.cjs');
const api = existsSync(modulePath) ? require(modulePath) : {};

function fixture(options = {}) {
  const events = [], windows = [];
  const previousParent = options.previousParent || null;
  const owner = new EventEmitter();
  Object.assign(owner, { parent: previousParent, destroyed: false, isDestroyed() { return this.destroyed; }, getParentWindow() { return this.parent; },
    setParentWindow(parent) { this.parent = parent; events.push(parent ? 'attach' : 'detach'); }, isAlwaysOnTop: () => true,
    hide() { throw Error('must not hide owner'); }, focus() { throw Error('must not steal focus'); } });
  class FakeWindow extends EventEmitter {
    constructor(settings) { super();this.options = settings;this.destroyed = false;this.visible = false;this.opacity = 0;this.parent = null;windows.push(this); }
    isDestroyed() { return this.destroyed; }
    setIgnoreMouseEvents(value, settings) { this.ignore = { value, settings }; }
    setBackgroundMaterial(value) { if (options.materialFails) throw Error('acrylic unavailable');this.material = value; }
    setMenu() {}
    setBounds(value) { this.bounds = value;this.boundsCalls=(this.boundsCalls||0)+1; }
    setShape(value) { this.shape = value;this.shapeCalls=(this.shapeCalls||0)+1; }
    setParentWindow(value) { this.parent = value; }
    getParentWindow() { return this.parent; }
    setAlwaysOnTop(value) { this.topmost = value; }
    setOpacity(value) { this.opacity = value; }
    showInactive() { this.visible = true;events.push('show'); }
    hide() { this.visible = false;events.push('hide'); }
    destroy() { events.push('destroy');this.destroyed = true;this.emit('closed'); }
  }
  const failures = [];
  const controller = api.createNativeFrost({ BaseWindow: FakeWindow, owner, supported: options.supported !== false, onFailure: error => failures.push(error) });
  return { controller, windows, owner, events, failures, previousParent };
}

test('unsupported systems never create a native window', async () => {
  assert.equal(typeof api.createNativeFrost, 'function');
  const { controller, windows } = fixture({ supported: false });
  assert.equal(controller.supported, false);
  assert.equal(await controller.prepare(), false);
  assert.equal(await controller.show({ duration: 0 }), false);
  controller.destroy();assert.equal(windows.length, 0);
});

test('native material is enabled only on the supported Windows build range', () => {
  assert.equal(api.supportsNativeFrost('win32', '10.0.22000'), false);
  assert.equal(api.supportsNativeFrost('win32', '10.0.22621'), true);
  assert.equal(api.supportsNativeFrost('win32', '10.0.26200'), true);
  assert.equal(api.supportsNativeFrost('darwin', '25.1.0'), false);
});

test('native backdrop is limited to sanitized panel bounds and passes all pointer events', async () => {
  const { controller, windows } = fixture();
  assert.equal(controller.setArea({ x: -300.2, y: 10.7, width: 12, height: 99999 }), true);
  assert.equal(controller.setArea({ x: NaN, y: 0, width: 100, height: 100 }), false);
  assert.equal(await controller.prepare(), true);
  const glass = windows[0];
  assert.deepEqual(glass.bounds, { x: -300, y: 11, width: 64, height: 8192 });
  assert.equal(glass.ignore.value, true);
  assert.equal(glass.options.focusable, false);
  assert.equal(glass.options.backgroundMaterial, 'acrylic');
  assert.equal(windows.length, 16);
  assert.ok(windows.every(window => !window.webContents && !window.options.webPreferences && !window.visible));
  controller.destroy();
});

test('glass stays below its UI and restores the original parent before hiding', async () => {
  const original = { isDestroyed: () => false };
  const { controller, windows, owner, events } = fixture({ previousParent: original });
  controller.setArea({ x: 10, y: 20, width: 600, height: 400 });
  assert.equal(await controller.show({ duration: 0 }), true);
  assert.equal(owner.parent, windows.at(-1));assert.equal(windows[0].opacity, 1);
  for(let index=1;index<windows.length;index++)assert.equal(windows[index].parent,windows[index-1]);
  events.length = 0;
  const hiding = controller.hide({ duration: 0 });
  assert.equal(owner.parent, original);
  assert.equal(windows[0].visible, false, 'zero-duration hide must finish before its promise is awaited');
  assert.equal(await hiding, true);
  assert.equal(events[0], 'attach');
  assert.equal(events.filter(value=>value==='hide').length,16);
  controller.destroy();
});

test('destroying the UI cancels native animation and releases the glass window', async () => {
  const { controller, windows, owner } = fixture();
  controller.setArea({ x: 0, y: 0, width: 200, height: 200 });
  await controller.show({ duration: 0 });
  const hiding = controller.hide({ duration: 200 });
  owner.destroyed = true;owner.emit('closed');
  assert.equal(await hiding, false);
  assert.ok(windows.every(window=>window.destroyed));
  assert.equal(controller.available, false);
});

test('reopening cancels an old fade without hiding the visible glass afterward', async () => {
  const { controller, windows, owner } = fixture();
  controller.setArea({ x: 0, y: 0, width: 200, height: 200 });
  await controller.show({ duration: 0 });
  const hiding = controller.hide({ duration: 80 });
  const reopening = controller.show({ duration: 0 });
  assert.equal(await hiding, false);assert.equal(await reopening, true);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(windows.every(window=>window.visible));assert.equal(owner.parent, windows.at(-1));
  controller.destroy();
});

test('an unsupported material fails once and cleans up without hiding the owner', async () => {
  const { controller, windows, owner, failures } = fixture({ materialFails: true });
  controller.setArea({ x: 0, y: 0, width: 200, height: 200 });
  assert.equal(await controller.show({ duration: 0 }), false);
  assert.equal(await controller.show({ duration: 0 }), false);
  assert.equal(controller.failed, true);assert.equal(controller.available, false);
  assert.equal(failures.length, 1);assert.equal(windows[0].destroyed, true);
  assert.equal(owner.parent, null);
});

test('hide or destroy during preparation prevents a delayed show', async () => {
  const { controller, windows, owner } = fixture();
  controller.setArea({ x: 0, y: 0, width: 200, height: 200 });
  const showing = controller.show({ duration: 0 });
  await controller.hide({ duration: 0 });
  assert.equal(await showing, false);assert.ok(windows.every(window=>!window.visible));
  await controller.show({ duration: 0 });controller.destroy();
  assert.equal(owner.parent, null);assert.equal(windows[0].destroyed, true);
  assert.equal(await controller.show({ duration: 0 }), false);
});

test('right and bottom shapes use DIP, covering the area once at every display scale', () => {
  for(const scaleFactor of [1,1.25,1.5,2]) {
    const layers=api.buildFrostLayers({width:200,height:120,scaleFactor});
    assert.equal(layers.length,16);
    assert.deepEqual(layers[0].shape,[{x:0,y:0,width:160,height:80}]);
    const rects=layers.flatMap(layer=>layer.shape);
    assert.equal(rects.reduce((total,rect)=>total+rect.width*rect.height,0),200*120);
    for(let first=0;first<rects.length;first++)for(let second=first+1;second<rects.length;second++) {
      const a=rects[first],b=rects[second];
      const overlapWidth=Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x));
      const overlapHeight=Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));
      assert.equal(overlapWidth*overlapHeight,0,'native bands must never blend over one another');
    }
    assert.equal(layers[0].alpha,1);
    for(let index=1;index<layers.length;index++)assert.ok(layers[index].alpha<layers[index-1].alpha);
    assert.ok(layers.at(-1).alpha<=1/255);
  }
});

test('preparation yields between batches and warmed show reuses windows synchronously', async () => {
  const { controller, windows, owner }=fixture();
  controller.setArea({x:0,y:0,width:200,height:120,scaleFactor:2});
  const preparing=controller.prepare();
  assert.ok(windows.length<16,'prewarming must not construct all native windows in one main-thread turn');
  await preparing;
  const showing=controller.show({duration:0});
  assert.equal(owner.parent,windows.at(-1));
  assert.ok(windows.every(window=>window.visible));
  await showing;await controller.hide({duration:0});await controller.show({duration:0});
  assert.equal(windows.length,16);
  assert.deepEqual(windows[0].bounds,{x:0,y:0,width:200,height:120});
  assert.deepEqual(windows[0].shape,[{x:0,y:0,width:160,height:80}]);
  controller.destroy();
});

test('unchanged geometry and visibility changes never rebuild native shapes', async () => {
  const {controller,windows}=fixture();
  const area={x:10,y:20,width:200,height:120,scaleFactor:2};
  controller.setArea(area);await controller.prepare();
  const boundsCalls=windows.map(window=>window.boundsCalls),shapeCalls=windows.map(window=>window.shapeCalls);
  controller.setArea({...area});await controller.show({duration:0});await controller.hide({duration:0});await controller.show({duration:0});
  assert.deepEqual(windows.map(window=>window.boundsCalls),boundsCalls);
  assert.deepEqual(windows.map(window=>window.shapeCalls),shapeCalls);
  controller.setArea({...area,x:50});
  assert.deepEqual(windows.map(window=>window.boundsCalls),boundsCalls.map(value=>value+1));
  assert.deepEqual(windows.map(window=>window.shapeCalls),shapeCalls);
  controller.setArea({...area,x:50,scaleFactor:1});
  assert.deepEqual(windows[0].shape,[{x:0,y:0,width:160,height:80}]);
  assert.deepEqual(windows.map(window=>window.shapeCalls),shapeCalls.map(value=>value+1),'DPI changes reapply DIP shapes so Chromium rescales for the new monitor');
  controller.destroy();
});
