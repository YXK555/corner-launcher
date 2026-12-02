const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const { EventEmitter } = require('node:events');
const { PassThrough, Writable } = require('node:stream');
const vm = require('node:vm');
const { createShortcutResolver } = require('../desktop/services/shortcuts.cjs');

async function fixtures(t, names = ['A', 'B', 'C']) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-resolution-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const paths = names.map(name => path.join(directory, `${name}.lnk`));
  await Promise.all(paths.map(file => fs.writeFile(file, 'fixture')));
  return paths;
}
const metadata = target => ({ path: target, exists: true, error: false, resolvedTarget: target.replace(/\.lnk$/, '.exe'), arguments: '--original', iconLocation: '' });
const deferred = () => { let resolve, reject;const promise = new Promise((yes, no) => { resolve = yes;reject = no; });return { promise, resolve, reject }; };

test('concurrent reordered and overlapping requests share one batch and independent results', async t => {
  const [a, b, c] = await fixtures(t);
  const calls = [];
  const resolve = createShortcutResolver(async paths => { calls.push(paths);return { items: paths.map(metadata).reverse() }; });
  const [first, second] = await Promise.all([resolve([a, b]), resolve([c, b, a])]);
  assert.equal(calls.length, 1);
  assert.deepEqual(new Set(calls[0]), new Set([a, b, c]));
  assert.deepEqual(first.items.map(item => item.path), [a, b]);
  assert.deepEqual(second.items.map(item => item.path), [c, b, a]);
  first.items[0].arguments = '--mutated';first.items.length = 0;
  assert.equal(second.items[2].arguments, '--original');
  assert.equal((await resolve([a])).items[0].arguments, '--original');
  assert.equal(calls.length, 1, 'unchanged files reuse successful metadata');
});

test('a later subset joins a still-running resolution', async t => {
  const [a, b] = await fixtures(t);
  const started = deferred(), release = deferred();let calls = 0;
  const resolve = createShortcutResolver(async paths => { calls++;started.resolve();await release.promise;return { items: paths.map(metadata) }; });
  const first = resolve([a, b]);await started.promise;
  const second = resolve([b]);
  await new Promise(done => setImmediate(done));release.resolve();
  const results = await Promise.all([first, second]);
  assert.equal(calls, 1);assert.deepEqual(results[1].items.map(item => item.path), [b]);
});

test('actual file changes and deletion invalidate cached metadata', async t => {
  const [a] = await fixtures(t);let calls = 0;
  const resolve = createShortcutResolver(async paths => { calls++;return { items: paths.map(metadata) }; });
  await resolve([a]);await resolve([a]);assert.equal(calls, 1);
  await fs.appendFile(a, '-changed');await resolve([a]);assert.equal(calls, 2);
  await fs.rm(a);assert.deepEqual((await resolve([a])).items, []);
  await fs.writeFile(a, 'replacement');await resolve([a]);assert.equal(calls, 3);
});

test('mtime, ctime and size independently invalidate the signature', async t => {
  const [a] = await fixtures(t);let calls = 0;
  let signature = { mtimeNs: 1n, ctimeNs: 1n, size: 7n, ino: 1n, isFile: () => true };
  const resolve = createShortcutResolver(async paths => { calls++;return { items: paths.map(metadata) }; }, { stat: async () => ({ ...signature }) });
  await resolve([a]);
  for (const key of ['mtimeNs', 'ctimeNs', 'size']) { signature[key]++;await resolve([a]); }
  assert.equal(calls, 4);
});

test('failed batches and failed individual resolutions are retried', async t => {
  const [a] = await fixtures(t);let calls = 0;
  const resolve = createShortcutResolver(async paths => {
    calls++;
    if (calls === 1) throw Error('temporary failure');
    return { items: paths.map(target => ({ ...metadata(target), error: calls === 2 })) };
  });
  const failed = await Promise.allSettled([resolve([a]), resolve([a])]);
  assert.ok(failed.every(result => result.status === 'rejected'));assert.equal(calls, 1);
  assert.equal((await resolve([a])).items[0].error, true);
  assert.equal((await resolve([a])).items[0].error, false);
  await resolve([a]);assert.equal(calls, 3);
});

test('a failed item retries immediately while its batch sibling is still checking the file', async t => {
  const [a, b] = await fixtures(t);const releaseSibling = deferred();let bStats = 0, calls = 0;
  const resolve = createShortcutResolver(async paths => {
    calls++;
    return { items: paths.map(target => ({ ...metadata(target), error: target === a && calls === 1 })) };
  }, { stat: async (...args) => {
    if (args[0] === b && ++bStats === 2) await releaseSibling.promise;
    return fs.stat(...args);
  } });
  const first = resolve([a]), sibling = resolve([b]);
  try {
    assert.equal((await first).items[0].error, true);
    assert.equal((await resolve([a])).items[0].error, false);
    assert.equal(calls, 2);
  } finally { releaseSibling.resolve();await sibling; }
});

test('a file changed during resolution never caches or returns its stale metadata', async t => {
  const [a] = await fixtures(t);const started = deferred(), release = deferred();let calls = 0;
  const resolve = createShortcutResolver(async paths => { calls++;if (calls === 1) { started.resolve();await release.promise; }return { items: paths.map(metadata) }; });
  const first = resolve([a]);await started.promise;
  await fs.appendFile(a, '-new');release.resolve();
  assert.deepEqual((await first).items, []);
  assert.equal((await resolve([a])).items.length, 1);assert.equal(calls, 2);
});

test('an older batch finishing last cannot overwrite metadata for a changed shortcut', async t => {
  const [a] = await fixtures(t);const started = deferred(), release = deferred();let calls = 0;
  const resolve = createShortcutResolver(async paths => {
    const version = ++calls;
    if (version === 1) { started.resolve();await release.promise; }
    return { items: paths.map(target => ({ ...metadata(target), arguments: `--version-${version}` })) };
  });
  const old = resolve([a]);await started.promise;
  await fs.appendFile(a, '-new');
  assert.equal((await resolve([a])).items[0].arguments, '--version-2');
  release.resolve();assert.deepEqual((await old).items, []);
  assert.equal((await resolve([a])).items[0].arguments, '--version-2');assert.equal(calls, 2);
});

test('the metadata cache evicts its least recently used entry at the configured bound', async t => {
  const [a, b, c] = await fixtures(t);const calls = [];
  const resolve = createShortcutResolver(async paths => { calls.push(paths);return { items: paths.map(metadata) }; }, { maxEntries: 2 });
  await resolve([a, b]);await resolve([a]);await resolve([c]);await resolve([a]);await resolve([b]);
  assert.deepEqual(calls, [[a, b], [c], [b]]);
});

test('real icons and inspect flows share parsing while still checking current target existence', async t => {
  const [a, b] = await fixtures(t);
  for (const link of [a, b]) await fs.writeFile(metadata(link).resolvedTarget, 'not an executable');
  const calls = [];
  const childProcess = { spawn() {
    const child = new EventEmitter();child.stdout = new PassThrough();child.stderr = new PassThrough();child.kill = () => {};
    let input = '';
    child.stdin = new Writable({ write(chunk, _encoding, done) { input += chunk;done(); }, final(done) {
      const request = JSON.parse(input);calls.push(request);
      setImmediate(() => {
        assert.ok(['resolve', 'icons'].includes(request.operation));
        const items = request.operation === 'resolve' ? request.paths.map(metadata) : [];
        child.stdout.end(JSON.stringify({ items }));child.emit('close', 0);
      });done();
    } });
    return child;
  } };
  const context = { module: { exports: {} }, require: name => name === 'node:child_process' ? childProcess : require(name),
    __dirname: path.join(__dirname, '../desktop/services'), Buffer, URL, process, setImmediate, setTimeout, clearTimeout };
  vm.runInNewContext(readFileSync(path.join(__dirname, '../desktop/services/shortcuts.cjs'), 'utf8'), context);
  const service = context.module.exports.createShortcutService({ app: { getFileIcon: async () => ({ isEmpty: () => false, toDataURL: () => 'data:image/png;base64,AQ==' }) } });
  const entries = [a, b].map((target, index) => ({ id: `custom-${index}`, name: String(index), kind: 'file', target }));
  const [icons, report] = await Promise.all([service.icons(entries), service.inspect([...entries].reverse())]);
  assert.deepEqual(calls.map(request => request.operation), ['resolve', 'icons']);
  assert.deepEqual(Array.from(icons, result => result.id), ['custom-0', 'custom-1']);
  assert.deepEqual(Array.from(report.results, result => result.id), ['custom-1', 'custom-0']);
  assert.ok(report.results.every(result => result.status === 'ok'));
  await fs.rm(metadata(a).resolvedTarget);
  const checked = await service.inspect(entries);
  assert.equal(checked.results[0].status, 'missing');
  await service.icons(entries);
  assert.equal(calls.length, 2, 'metadata and high resolution icon lookups are both cached');
});
