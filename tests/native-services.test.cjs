const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { existsSync } = require('node:fs');
const { spawnSync } = require('node:child_process');

const modulePath = path.join(__dirname, '../desktop/services/shortcuts.cjs');
const api = existsSync(modulePath) ? require(modulePath) : {};

test('rejects executable URLs, relative paths, control characters and device paths', () => {
  assert.equal(typeof api.validateTarget, 'function', 'native target validation is implemented');
  for (const target of ['javascript:alert(1)', 'file:///C:/a.exe', 'shell:AppsFolder', 'ftp://example.com', 'https://user:secret@example.com/', './app.exe', 'C:app.exe', '\\app.exe', 'C:\\bad\n.exe', '\\\\?\\C:\\app.exe']) {
    assert.throws(() => api.validateTarget(target));
  }
  assert.equal(api.validateTarget('https://example.com/a?b=1').kind, 'url');
  assert.equal(api.validateTarget('C:\\Apps\\Sample.exe').kind, 'local');
  assert.equal(api.validateTarget('\\\\server\\share\\Sample.exe').kind, 'local');
});

test('preserves spaces and shell metacharacters as literal path data', () => {
  const target = 'C:\\Apps\\A $() `; & apostrophe\'\\Sample.exe';
  assert.equal(api.validateTarget(target).target, target);
  assert.throws(() => api.validateEntry({ id: 'a', name: 'A', kind: 'url', target }));
});

test('repair requires an exact application name and executable identity', () => {
  const original = { id: 'custom-old', name: 'My renamed item', shortcutName: 'Sample', target: 'C:\\Old\\Sample.lnk', resolvedTarget: 'C:\\OldApp\\sample.exe', arguments: '--profile Work' };
  const candidate = { name: 'Sample', shortcutName: 'Sample', target: 'C:\\Menu\\Sample.lnk', resolvedTarget: 'C:\\NewApp\\sample.exe', arguments: '--profile Work' };
  assert.equal(api.chooseRepairCandidate(original, [candidate]), candidate);
  assert.equal(api.chooseRepairCandidate(original, [{ ...candidate, resolvedTarget: 'C:\\NewApp\\other.exe' }]), null);
  assert.equal(api.chooseRepairCandidate(original, [{ ...candidate, arguments: '--profile Personal' }]), null);
  assert.equal(api.chooseRepairCandidate(original, [{ ...candidate, shortcutName: 'Other App' }]), null);
});

test('repair never chooses between two different installations', () => {
  const original = { name: 'Sample', target: 'C:\\Old\\Sample.lnk', resolvedTarget: 'C:\\OldApp\\sample.exe' };
  const first = { name: 'Sample', target: 'C:\\Menu\\Sample.lnk', resolvedTarget: 'C:\\Apps1\\sample.exe' };
  const second = { ...first, target: 'C:\\Desktop\\Sample.lnk', resolvedTarget: 'C:\\Apps2\\sample.exe' };
  assert.equal(api.chooseRepairCandidate(original, [first, second]), null);
  assert.equal(api.chooseRepairCandidate(original, [first, { ...first, target: 'C:\\Desktop\\Sample.lnk' }]), first);
});

test('repair never reports another known broken shortcut as a fix', () => {
  const original = { name: 'Sample', shortcutName: 'Sample', target: 'C:\\Old\\Sample.lnk', resolvedTarget: 'C:\\OldApp\\sample.exe' };
  const broken = { name: 'Sample', shortcutName: 'Sample', target: 'C:\\Menu\\Sample.lnk', resolvedTarget: 'C:\\OldApp\\sample.exe', needsRelink: true };
  assert.equal(api.chooseRepairCandidate(original, [broken]), null);
});

test('shortcut identity keeps different launch arguments separate', () => {
  assert.notEqual(api.identityKey({ target: 'C:\\Menu\\A.lnk', resolvedTarget: 'C:\\App\\app.exe', arguments: '--one' }), api.identityKey({ target: 'C:\\Menu\\B.lnk', resolvedTarget: 'C:\\App\\app.exe', arguments: '--two' }));
  assert.equal(api.identityKey({ target: 'C:\\Menu\\A.lnk', resolvedTarget: 'C:\\App\\app.exe' }), api.identityKey({ target: 'C:\\Desktop\\B.lnk', resolvedTarget: 'c:\\app\\APP.EXE' }));
});

test('scan source uses known Windows folders including redirected desktops', () => {
  const roots = [{ path: 'D:\\Work Surface', source: 'desktop' }, { path: 'C:\\Menu', source: 'startmenu' }];
  assert.equal(api.shortcutSource('d:\\work surface\\Sample.lnk', roots), 'desktop');
  assert.equal(api.shortcutSource('C:\\Menu\\Tools\\Sample.lnk', roots), 'startmenu');
  assert.equal(api.shortcutSource('C:\\MenuBackup\\Sample.lnk', roots), undefined);
});

test('inspection distinguishes real missing paths from unverified web addresses', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-native-'));
  try {
    const file = path.join(dir, 'present.txt');
    await fs.writeFile(file, 'sample');
    const service = api.createShortcutService({});
    const { results } = await service.inspect([
      { id: 'custom-present', name: 'Present', kind: 'file', target: file },
      { id: 'custom-missing', name: 'Missing', kind: 'file', target: path.join(dir, 'gone.exe') },
      { id: 'custom-web', name: 'Web', kind: 'url', target: 'https://example.invalid/' },
    ]);
    assert.deepEqual(results.map(result => result.status), ['ok', 'missing', 'unverified']);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('PowerShell JSON stdin transports metacharacters without evaluating them', { skip: process.platform !== 'win32' }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-native-'));
  try {
    const malicious = path.join(dir, "missing '; $(throw 'evaluated') ` &.lnk");
    const result = await api.runPowerShell('resolve', { paths: [malicious] });
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].path, malicious);
    assert.equal(result.items[0].exists, false);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

function writeShortcut(link, target, argumentsValue = '', iconLocation = '') {
  const source = `[Console]::InputEncoding=[Text.UTF8Encoding]::new($false); $v=[Console]::In.ReadToEnd()|ConvertFrom-Json; $w=New-Object -ComObject WScript.Shell; $l=$w.CreateShortcut($v.link); $l.TargetPath=$v.target; $l.Arguments=$v.arguments; $l.WorkingDirectory=[IO.Path]::GetDirectoryName($v.target); if($v.iconLocation){$l.IconLocation=$v.iconLocation}; $l.Save()`;
  const executable = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const result = spawnSync(executable, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(source, 'utf16le').toString('base64')], { windowsHide: true, encoding: 'utf8', input: JSON.stringify({ link, target, arguments: argumentsValue, iconLocation }) });
  assert.equal(result.status, 0, 'temporary shortcut fixture is created');
}

test('real .lnk import retains launch arguments and detects a deleted target', { skip: process.platform !== 'win32' }, async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-native-')));
  try {
    const target = path.join(dir, 'Sample.exe');
    const link = path.join(dir, "Sample '; $() ` &.lnk");
    await fs.writeFile(target, 'fixture never launched');
    writeShortcut(link, target, '--profile "work profile"');
    const service = api.createShortcutService({});
    const [entry] = await service.pickEntries([link]);
    assert.equal(entry.target, link);
    assert.equal(entry.resolvedTarget, target);
    assert.equal(entry.arguments, '--profile "work profile"');
    assert.equal(api.validateEntry(entry).identity, entry.identity, 'persisted identity survives input validation');
    assert.equal((await service.inspect([entry])).results[0].status, 'ok');
    await fs.unlink(target);
    assert.equal((await service.inspect([entry])).results[0].status, 'missing');
    const [broken] = await service.pickEntries([link]);
    assert.equal(broken.needsRelink, true);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('shortcut icons prefer the resolved program instead of a nonempty generic .lnk icon', { skip: process.platform !== 'win32' }, async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-native-')));
  try {
    const target = path.join(dir, 'Sample.exe'), link = path.join(dir, 'Sample.lnk');
    await fs.writeFile(target, 'fixture never launched');writeShortcut(link, target);
    const calls = [];
    const service = api.createShortcutService({ app: { async getFileIcon(value) {
      calls.push(value);return { isEmpty: () => false, toDataURL: () => value === target ? 'data:image/png;base64,ZXhl' : 'data:image/png;base64,bG5r' };
    } } });
    const [entry] = await service.pickEntries([link]);
    assert.equal(entry.icon, 'data:image/png;base64,ZXhl');
    assert.equal(calls[0], target);
    const [refreshed] = await service.icons([{ ...entry, icon: 'data:image/png;base64,bG5r' }]);
    assert.equal(refreshed.id, entry.id);
    assert.equal(refreshed.icon, 'data:image/png;base64,ZXhl');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('icon locations preserve literal commas, signed resource indexes and environment paths', () => {
  assert.deepEqual(api.parseIconLocation('"C:\\Icons\\App, custom.dll", -12'), { path: 'C:\\Icons\\App, custom.dll', index: -12 });
  assert.deepEqual(api.parseIconLocation('%SystemRoot%\\System32\\shell32.dll,3', { SystemRoot: 'C:\\Windows' }), { path: 'C:\\Windows\\System32\\shell32.dll', index: 3 });
  assert.equal(api.parseIconLocation(',0'), null);
  assert.equal(api.parseIconLocation('https://example.com/icon.ico,0'), null);
});

test('indexed icon resources are extracted independently and survive shortcut metadata validation', { skip: process.platform !== 'win32' }, async () => {
  const library = path.join(process.env.SystemRoot, 'System32', 'shell32.dll');
  const result = await api.runPowerShell('icons', { items: [{ path: library, index: 0 }, { path: library, index: 1 }] });
  assert.equal(result.items.length, 2);
  for (const item of result.items) assert.match(item.icon, /^data:image\/png;base64,iVBOR/);
  assert.notEqual(result.items[0].icon, result.items[1].icon);
  const value = { id: 'custom-test', name: 'Sample', target: 'C:\\Menu\\Sample.lnk', kind: 'file', iconLocation: library + ',1' };
  assert.equal(api.validateEntry(value).iconLocation, value.iconLocation);
});

test('a shortcut explicit indexed resource takes precedence over its executable icon', { skip: process.platform !== 'win32' }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-native-'));
  try {
    const target = path.join(dir, 'Sample.exe'), link = path.join(dir, 'Sample.lnk');
    const iconLocation = path.join(process.env.SystemRoot, 'System32', 'shell32.dll') + ',1';
    await fs.writeFile(target, 'fixture never launched');writeShortcut(link, target, '', iconLocation);
    let calls = 0;
    const service = api.createShortcutService({ app: { async getFileIcon() { calls++;return { isEmpty: () => false, toDataURL: () => 'data:image/png;base64,ZXhl' }; } } });
    const [entry] = await service.pickEntries([link]);
    assert.match(entry.icon, /^data:image\/png;base64,iVBOR/);
    assert.equal(calls, 0, 'explicit indexed resource must be selected before fallback executable');
    assert.equal(entry.iconLocation, iconLocation);
    assert.equal((await service.inspect([entry])).results[0].iconLocation, iconLocation);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('launch uses the literal shortcut and never forwards disallowed URL schemes', async () => {
  const calls = [];
  const service = api.createShortcutService({ shell: {
    async openPath(target) { calls.push(['path', target]); return ''; },
    async openExternal(target) { calls.push(['url', target]); },
  } });
  const target = 'C:\\Programs\\App $() &.lnk';
  await service.launch({ id: 'custom-test', name: 'App', kind: 'file', target, resolvedTarget: 'C:\\Apps\\app.exe', arguments: '--profile Work' });
  assert.deepEqual(calls, [['path', target]]);
  await assert.rejects(service.launch({ id: 'custom-bad', name: 'Bad', kind: 'url', target: 'javascript:alert(1)' }));
  assert.equal(calls.length, 1);
});

test('Steam .url shortcuts remain existing local files and never use openExternal', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-native-'));
  try {
    const target = path.join(dir, 'Example Game.url');
    await fs.writeFile(target, '[InternetShortcut]\r\nURL=steam://rungameid/123456\r\n');
    const calls = [];
    const service = api.createShortcutService({ shell: {
      async openPath(value) { calls.push(['path', value]); return ''; },
      async openExternal(value) { calls.push(['url', value]); },
    } });
    const [entry] = await service.pickEntries([target]);
    assert.equal(entry.kind, 'file');
    assert.equal(entry.target, target);
    assert.equal((await service.inspect([entry])).results[0].status, 'unverified');
    await service.launch(entry);
    assert.deepEqual(calls, [['path', target]]);
    await assert.rejects(service.launch(entry, { admin: true }));
    assert.equal(calls.length, 1);
    await fs.unlink(target);
    assert.equal((await service.inspect([entry])).results[0].status, 'missing');
    await assert.rejects(service.launch(entry));
    assert.equal(calls.length, 1, 'a deleted protocol shortcut is never forwarded for opening');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
