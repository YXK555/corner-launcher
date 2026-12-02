'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { inflateSync } = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { runPowerShell, createShortcutService } = require('../desktop/services/shortcuts.cjs');

function iconFrame(size, noise = false) {
  const pixels = size * size * 4;
  const dib = Buffer.alloc(40 + pixels + Math.ceil(size / 32) * 4 * size);
  dib.writeUInt32LE(40, 0);dib.writeInt32LE(size, 4);dib.writeInt32LE(size * 2, 8);
  dib.writeUInt16LE(1, 12);dib.writeUInt16LE(32, 14);dib.writeUInt32LE(pixels, 20);
  let seed = 123456789;
  for (let offset = 40; offset < 40 + pixels; offset += 4) {
    if (noise) { seed ^= seed << 13;seed ^= seed >>> 17;seed ^= seed << 5;dib[offset] = seed & 255;dib[offset + 1] = seed >>> 8 & 255;dib[offset + 2] = seed >>> 16 & 255; }
    else { dib[offset + 1] = size === 256 ? 255 : 0;dib[offset + 2] = size === 32 ? 255 : 0; }
    dib[offset + 3] = 255;
  }
  return dib;
}
async function writeIcon(file, noise = false) {
  const frames = [iconFrame(32), iconFrame(256, noise)];
  const header = Buffer.alloc(6 + 16 * frames.length);
  header.writeUInt16LE(1, 2);header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  for (const [i, frame] of frames.entries()) {
    const start = 6 + 16 * i;header[start] = header[start + 1] = i ? 0 : 32;
    header.writeUInt16LE(1, start + 4);header.writeUInt16LE(32, start + 6);
    header.writeUInt32LE(frame.length, start + 8);header.writeUInt32LE(offset, start + 12);offset += frame.length;
  }
  await fs.writeFile(file, Buffer.concat([header, ...frames]));
}
function pngInfo(icon) {
  const png = Buffer.from(icon.split(',')[1], 'base64');
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  const data = [];
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') data.push(png.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  assert.equal(png[24], 8);assert.equal(png[25], 6, 'native icon bitmap has RGBA pixels');
  // Every PNG row filter has a zero predictor for the very first pixel.
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20), firstPixel: [...inflateSync(Buffer.concat(data)).subarray(1, 5)] };
}
const windows = { skip: process.platform !== 'win32' };

test('native extraction chooses the detailed 256 px frame instead of enlarging the 32 px frame', windows, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-hd-icon-'));
  try {
    const file = path.join(dir, 'Two resolutions.ico');await writeIcon(file);
    const { items } = await runPowerShell('icons', { items: [{ path: file, index: 0 }] });
    assert.deepEqual(pngInfo(items[0].icon), { width: 256, height: 256, firstPixel: [0, 255, 0, 255] });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('high detail native icons remain within the persisted icon size limit', windows, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-hd-icon-'));
  try {
    const file = path.join(dir, 'Detailed.ico');await writeIcon(file, true);
    const { items } = await runPowerShell('icons', { items: [{ path: file, index: 0 }] });
    const image = pngInfo(items[0].icon);
    assert.ok(image.width >= 160, 'enough pixels for an 80 px icon on a 200% display');
    assert.ok(items[0].icon.length < 200000, 'state validation must not discard a detailed icon');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('shortcuts without an explicit icon resource refresh and cache the resolved high resolution image', windows, async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-hd-icon-')));
  try {
    const file = path.join(dir, 'Application.ico'), link = path.join(dir, 'Application.lnk');await writeIcon(file);
    const script = '[Console]::InputEncoding=[Text.UTF8Encoding]::new($false);$v=[Console]::In.ReadToEnd()|ConvertFrom-Json;$w=New-Object -ComObject WScript.Shell;$l=$w.CreateShortcut($v.link);$l.TargetPath=$v.target;$l.Save()';
    const result = spawnSync(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, encoding: 'utf8', input: JSON.stringify({ link, target: file }) });
    assert.equal(result.status, 0);
    const service = createShortcutService({ app: { getFileIcon: async () => ({ isEmpty: () => false, toDataURL: () => 'data:image/png;base64,bG93' }) } });
    const [entry] = await service.pickEntries([link]);
    assert.deepEqual(pngInfo(entry.icon), { width: 256, height: 256, firstPixel: [0, 255, 0, 255] });
    const [refreshed] = await service.icons([{ ...entry, icon: 'data:image/png;base64,b2xk' }]);
    assert.equal(refreshed.icon, entry.icon);
    await fs.unlink(file);
    const [cached] = await service.icons([entry]);
    assert.equal(cached.icon, entry.icon, 'cached icons remain available without repeated disk extraction');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
