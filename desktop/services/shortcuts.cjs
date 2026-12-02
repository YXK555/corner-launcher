'use strict';

const fs = require('node:fs/promises');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const CONTROL = /[\u0000-\u001f\u007f]/;
const MAX_ENTRIES = 5000;
const MAX_TARGET_LENGTH = 32767;
const canonical = value => path.win32.normalize(value).replace(/[\\/]+$/, '').toLowerCase();
const basename = value => path.win32.basename(value || '').toLowerCase();
const cleanName = value => String(value || '').replace(/\.(?:lnk|url|exe)$/i, '').trim().toLocaleLowerCase('en-US');
const args = entry => entry.arguments || '';
const isShortcut = target => /\.lnk$/i.test(target);

function validateTarget(value) {
  if (typeof value !== 'string' || !value || value.length > MAX_TARGET_LENGTH || CONTROL.test(value)) {
    throw new TypeError('目标地址为空、过长或含有控制字符。');
  }
  if (/^https?:/i.test(value)) {
    let url;
    try { url = new URL(value); } catch { throw new TypeError('网址格式无效。'); }
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname) throw new TypeError('仅支持 HTTP 或 HTTPS 网址。');
    if (url.username || url.password) throw new TypeError('网址不能包含账号或密码。');
    return { kind: 'url', target: url.href };
  }
  const drivePath = /^[a-z]:[\\/]/i.test(value);
  const uncPath = /^\\\\[^\\/.?][^\\/]*[\\/][^\\/]+/.test(value);
  if ((!drivePath && !uncPath) || /^\\\\[?.]\\/.test(value) || /[<>"|?*]/.test(value) || /:/.test(value.slice(drivePath ? 2 : 0))) {
    throw new TypeError('请选择完整的本地路径或 HTTP/HTTPS 网址。');
  }
  return { kind: 'local', target: value };
}

function validateEntry(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('快捷方式数据无效。');
  if (typeof value.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value.id)) throw new TypeError('快捷方式标识无效。');
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 256 || CONTROL.test(value.name)) throw new TypeError('快捷方式名称无效。');
  if (!['file', 'folder', 'url'].includes(value.kind)) throw new TypeError('快捷方式类型无效。');
  const target = validateTarget(value.target);
  if ((target.kind === 'url') !== (value.kind === 'url')) throw new TypeError('快捷方式类型与目标不匹配。');
  const result = { id: value.id, name: value.name, kind: value.kind, target: target.target, needsRelink: value.needsRelink === true };
  for (const field of ['resolvedTarget', 'arguments', 'workingDirectory', 'shortcutName', 'identity', 'source', 'iconLocation']) {
    if (typeof value[field] === 'string' && value[field].length <= MAX_TARGET_LENGTH && !CONTROL.test(value[field])) result[field] = value[field];
  }
  if (typeof value.icon === 'string' && /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(value.icon) && value.icon.length <= 1024 * 1024) result.icon = value.icon;
  return result;
}

function validateEntries(entries) {
  if (!Array.isArray(entries) || entries.length > MAX_ENTRIES) throw new TypeError('快捷方式列表无效或过大。');
  return entries.map(validateEntry);
}

function identityKey(entry) {
  if (entry.kind === 'url' || /^https?:/i.test(entry.target || '')) return `url:${entry.target}`;
  return `local:${canonical(entry.resolvedTarget || entry.target)}\u0000${args(entry)}`;
}

function shortcutSource(target, roots) {
  const normalized = canonical(target);
  return roots.find(root => normalized.startsWith(canonical(root.path) + '\\'))?.source;
}

function parseIconLocation(value, environment = process.env) {
  if (typeof value !== 'string' || value.length > MAX_TARGET_LENGTH || CONTROL.test(value)) return null;
  const indexed = value.trim().match(/^(.*),\s*(-?\d+)\s*$/);
  const index = indexed ? Number(indexed[2]) : 0;
  if (!Number.isInteger(index) || Math.abs(index) > 65535) return null;
  const variables = new Map(Object.entries(environment).map(([key, entry]) => [key.toLowerCase(), entry]));
  const target = (indexed ? indexed[1] : value).trim().replace(/^"(.*)"$/, '$1').replace(/%([^%]+)%/g, (match, key) => variables.get(key.toLowerCase()) || match);
  try { return validateTarget(target).kind === 'local' ? { path: target, index } : null; } catch { return null; }
}

function chooseRepairCandidate(original, candidates) {
  const originalName = cleanName(original.shortcutName || path.win32.basename(original.target || '') || original.name);
  const originalExe = original.resolvedTarget || (/\.exe$/i.test(original.target || '') ? original.target : '');
  // Without a known executable, a similarly named shortcut is not proof of identity.
  if (!originalExe || !/\.exe$/i.test(originalExe)) return null;
  const matches = candidates.filter(candidate => {
    if (candidate.needsRelink) return false;
    const target = candidate.resolvedTarget || candidate.target;
    if (!/\.exe$/i.test(target || '') || basename(target) !== basename(originalExe) || args(candidate) !== args(original)) return false;
    if (canonical(target) === canonical(originalExe)) return true;
    return cleanName(candidate.shortcutName || candidate.name) === originalName;
  });
  const unique = new Map();
  for (const candidate of matches) if (!unique.has(identityKey(candidate))) unique.set(identityKey(candidate), candidate);
  return unique.size === 1 ? [...unique.values()][0] : null;
}

let encodedScript;
function runPowerShell(operation, payload = {}) {
  if (!['roots', 'resolve', 'installed', 'elevate', 'icons'].includes(operation)) return Promise.reject(new TypeError('不支持的系统操作。'));
  if (process.platform !== 'win32') return Promise.reject(new Error('原生快捷方式服务仅支持 Windows。'));
  if (operation === 'resolve') {
    if (!Array.isArray(payload.paths) || payload.paths.length > MAX_ENTRIES) return Promise.reject(new TypeError('路径列表无效。'));
    for (const target of payload.paths) if (validateTarget(target).kind !== 'local' || !isShortcut(target)) return Promise.reject(new TypeError('只能解析本地快捷方式。'));
  }
  if (operation === 'elevate' && validateTarget(payload.path).kind !== 'local') return Promise.reject(new TypeError('只能提升本地程序。'));
  if (operation === 'icons') {
    if (!Array.isArray(payload.items) || payload.items.length > 500) return Promise.reject(new TypeError('图标资源列表无效。'));
    for (const item of payload.items) if (!item || validateTarget(item.path).kind !== 'local' || !Number.isInteger(item.index) || Math.abs(item.index) > 65535) return Promise.reject(new TypeError('图标资源地址无效。'));
  }
  if (!encodedScript) encodedScript = Buffer.from(readFileSync(path.join(__dirname, 'windows-shortcuts.ps1'), 'utf8'), 'utf16le').toString('base64');
  const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodedScript], { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let settled = false;
    const finish = (error, result) => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolve(result); };
    const timer = setTimeout(() => { child.kill(); finish(new Error('Windows 快捷方式服务响应超时。')); }, operation === 'elevate' ? 120000 : 30000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; if (stdout.length > 16 * 1024 * 1024) { child.kill(); finish(new Error('Windows 快捷方式数据超出安全限制。')); } });
    child.stderr.resume();
    child.on('error', () => finish(new Error('无法启动 Windows 快捷方式服务。')));
    child.stdin.on('error', () => finish(new Error('Windows 快捷方式服务通信失败。')));
    child.on('close', code => {
      if (code !== 0) return finish(new Error(operation === 'elevate' ? '管理员启动已取消或未能完成。' : 'Windows 快捷方式服务未能完成操作。'));
      try { finish(null, JSON.parse(stdout.replace(/^\uFEFF/, ''))); } catch { finish(new Error('Windows 快捷方式服务返回了无效数据。')); }
    });
    child.stdin.end(JSON.stringify({ ...payload, operation }), 'utf8');
  });
}

async function statResult(target) {
  try { return { status: 'ok', stat: await fs.stat(target) }; }
  catch (error) { return { status: ['ENOENT', 'ENOTDIR'].includes(error.code) ? 'missing' : 'unverified' }; }
}

async function walkShortcuts(roots, warnings) {
  const found = [];
  const queue = roots.map(target => ({ target, depth: 0 }));
  let visited = 0;
  while (queue.length && found.length < MAX_ENTRIES && visited < 2500) {
    const { target, depth } = queue.shift();
    visited++;
    let children;
    try { children = await fs.readdir(target, { withFileTypes: true }); }
    catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error.code)) warnings.add('部分系统快捷方式目录无法读取。'); continue; }
    children.sort((a, b) => a.name.localeCompare(b.name));
    for (const child of children) {
      if (found.length >= MAX_ENTRIES) break;
      const childPath = path.join(target, child.name);
      if (child.isDirectory() && !child.isSymbolicLink() && depth < 6) queue.push({ target: childPath, depth: depth + 1 });
      else if (child.isFile() && /\.(lnk|url)$/i.test(child.name)) found.push(childPath);
    }
  }
  if (queue.length) warnings.add('快捷方式数量较多，本次已达到扫描上限。');
  return found;
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; results[index] = await fn(items[index], index); }
  }));
  return results;
}

function createShortcutResolver(resolvePaths, { stat = fs.stat, maxEntries = 1000 } = {}) {
  const cache = new Map(), inFlight = new Map();
  const capacity = Math.max(1, Math.min(MAX_ENTRIES, Math.floor(maxEntries) || 1000));
  let queued = [], scheduled = false;
  async function signature(target) {
    try {
      const value = await stat(target, { bigint: true });
      return value.isFile() ? [value.mtimeNs, value.ctimeNs, value.size, value.ino].join(':') : null;
    } catch { return null; }
  }
  function releaseJob(job) {
    if (inFlight.get(job.flightKey) === job) inFlight.delete(job.flightKey);
  }
  async function runBatch(jobs) {
    try {
      const response = await resolvePaths(jobs.map(job => job.target));
      const items = new Map((response.items || []).map(item => [canonical(item.path), item]));
      await mapLimit(jobs, 8, async job => {
        // A shortcut may be rewritten while PowerShell is reading it. Do not
        // publish or cache metadata whose file identity has since changed.
        const current = await signature(job.target);
        const item = current === job.signature ? items.get(job.key) : undefined;
        if (item?.exists && !item.error) {
          cache.delete(job.key);cache.set(job.key, { signature: current, item: { ...item } });
          while (cache.size > capacity) cache.delete(cache.keys().next().value);
        }
        releaseJob(job);job.resolve(item);
      });
    } catch (error) { for (const job of jobs) { releaseJob(job);job.reject(error); } }
    finally { for (const job of jobs) releaseJob(job); }
  }
  async function flush() {
    const requests = queued;queued = [];scheduled = false;
    try {
      const targets = new Map();
      for (const request of requests) for (const target of request.paths) targets.set(canonical(target), target);
      const snapshots = await mapLimit([...targets], 8, async ([key, target]) => ({ key, target, signature: await signature(target) }));
      const waits = new Map(), jobs = [];
      for (const snapshot of snapshots) {
        const cached = cache.get(snapshot.key);
        if (snapshot.signature && cached?.signature === snapshot.signature) {
          cache.delete(snapshot.key);cache.set(snapshot.key, cached);
          waits.set(snapshot.key, Promise.resolve(cached.item));continue;
        }
        cache.delete(snapshot.key);
        if (!snapshot.signature) { waits.set(snapshot.key, Promise.resolve(undefined));continue; }
        const flightKey = snapshot.key + '\u0000' + snapshot.signature;
        let job = inFlight.get(flightKey);
        if (!job) {
          job = { ...snapshot, flightKey };
          job.promise = new Promise((resolve, reject) => { job.resolve = resolve;job.reject = reject; });
          inFlight.set(flightKey, job);jobs.push(job);
        }
        waits.set(snapshot.key, job.promise);
      }
      for (const request of requests) {
        Promise.all(request.paths.map(target => waits.get(canonical(target))))
          .then(items => request.resolve({ items: items.filter(Boolean).map(item => ({ ...item })) }), request.reject);
      }
      for (let index = 0; index < jobs.length; index += MAX_ENTRIES) void runBatch(jobs.slice(index, index + MAX_ENTRIES));
    } catch (error) { for (const request of requests) request.reject(error); }
  }
  return paths => {
    if (!Array.isArray(paths) || paths.length > MAX_ENTRIES) return Promise.reject(new TypeError('路径列表无效。'));
    try { for (const target of paths) if (validateTarget(target).kind !== 'local' || !isShortcut(target)) throw new TypeError('只能解析本地快捷方式。'); }
    catch (error) { return Promise.reject(error); }
    return new Promise((resolve, reject) => {
      queued.push({ paths: [...paths], resolve, reject });
      // Batch requests from the same event-loop turn without a timed delay.
      if (!scheduled) { scheduled = true;setImmediate(flush); }
    });
  };
}

function createShortcutService({ shell, app, nativeImage } = {}) {
  const resolveShortcuts = createShortcutResolver(paths => runPowerShell('resolve', { paths }));
  const knownEntries = new Map();
  const iconCache = new Map();
  const resourceIconCache = new Map();
  const remember = entry => { knownEntries.set(canonical(entry.target), entry); return entry; };
  const entryId = target => `custom-${crypto.createHash('sha256').update(target).digest('hex').slice(0, 24)}`;

  const resourceKey = resource => canonical(resource.path) + ',' + resource.index;
  function iconResources(entry) {
    if (entry.kind === 'url') return [];
    const candidates = [parseIconLocation(entry.iconLocation)];
    for (const target of [entry.resolvedTarget, entry.target]) {
      if (typeof target === 'string' && /\.(?:exe|dll|ico)$/i.test(target)) candidates.push(parseIconLocation(target));
    }
    return [...new Map(candidates.filter(Boolean).map(resource => [resourceKey(resource), resource])).values()];
  }
  async function primeResourceIcons(entries) {
    const pending = new Map();
    for (const entry of entries) {
      for (const resource of iconResources(entry)) {
        if (!resourceIconCache.has(resourceKey(resource))) pending.set(resourceKey(resource), resource);
      }
    }
    const resources = [...pending.values()];
    // A batch stays below the 16 MB bridge limit even with detailed 256 px icons.
    for (let index = 0; index < resources.length; index += 64) {
      const batch = resources.slice(index, index + 64);
      for (const resource of batch) resourceIconCache.set(resourceKey(resource), null);
      try {
        const response = await runPowerShell('icons', { items: batch });
        for (const item of response.items || []) if (typeof item.icon === 'string' && /^data:image\/png;base64,[a-z0-9+/=]+$/i.test(item.icon)) resourceIconCache.set(resourceKey(item), item.icon);
      } catch { /* Fall through to Electron's file icon extraction. */ }
    }
  }

  async function addIcon(entry) {
    if (entry.kind === 'url') return entry;
    const key = [entry.target, entry.resolvedTarget || '', entry.iconLocation || ''].map(canonical).join('\u0000');
    if (iconCache.has(key)) return { ...entry, icon: iconCache.get(key) };
    const resources = iconResources(entry);
    const resource = resources[0];
    const extracted = resources.map(value => resourceIconCache.get(resourceKey(value))).find(Boolean);
    if (extracted) {
      if (iconCache.size >= 1000) iconCache.delete(iconCache.keys().next().value);
      iconCache.set(key, extracted); return { ...entry, icon: extracted };
    }
    const fresh = { ...entry };delete fresh.icon;
    if (!app?.getFileIcon) return fresh;
    for (const target of [...new Set([resource?.path, entry.resolvedTarget, entry.target].filter(Boolean))]) {
      try {
        if (validateTarget(target).kind !== 'local') continue;
        const icon = await app.getFileIcon(target, { size: 'large' });
        if (icon && !icon.isEmpty()) {
          const data = icon.toDataURL();
          if (iconCache.size >= 1000) iconCache.delete(iconCache.keys().next().value);
          iconCache.set(key, data);
          return { ...entry, icon: data };
        }
      } catch { /* A failed icon never prevents using a shortcut. */ }
    }
    return fresh;
  }

  async function makeEntries(targets, warnings = new Set(), roots = []) {
    const shortcutPaths = targets.filter(target => isShortcut(target));
    const resolved = new Map();
    if (shortcutPaths.length) {
      try {
        const response = await runPowerShell('resolve', { paths: shortcutPaths });
        for (const item of response.items || []) resolved.set(canonical(item.path), item);
      } catch { warnings.add('部分快捷方式无法解析；仍可尝试打开。'); }
    }
    const entries = (await mapLimit(targets, 8, async target => {
      const checked = validateTarget(target);
      let name = checked.kind === 'url' ? new URL(checked.target).hostname : path.win32.basename(target).replace(/\.(?:lnk|url)$/i, '');
      let entry = { id: entryId(checked.kind === 'url' ? checked.target : canonical(target)), name: name || target, kind: checked.kind === 'url' ? 'url' : 'file', target: checked.target, needsRelink: false };
      const source = shortcutSource(target, roots);
      if (source) entry.source = source;
      if (checked.kind === 'local') {
        const status = await statResult(target);
        if (status.status !== 'ok') { warnings.add('已跳过无法读取或不存在的快捷方式。'); return null; }
        if (status.stat.isDirectory()) entry.kind = 'folder';
        else if (/\.url$/i.test(target)) {
          try {
            const content = await fs.readFile(target, 'utf8');
            const match = content.match(/^URL\s*=\s*(.+)$/im);
            if (match && /^https?:/i.test(match[1].trim())) {
              entry.target = validateTarget(match[1].trim()).target;
              entry.kind = 'url';
            }
            // Steam and other registered protocols remain opaque local .url files.
            // They are opened through Windows only; never forwarded to openExternal.
          } catch { warnings.add('部分网络快捷方式无法读取。'); return null; }
        } else if (isShortcut(target)) {
          const metadata = resolved.get(canonical(target));
          if (metadata) {
            entry = { ...entry, resolvedTarget: metadata.resolvedTarget || '', arguments: metadata.arguments || '', workingDirectory: metadata.workingDirectory || '', iconLocation: metadata.iconLocation || '', shortcutName: name };
            if (metadata.resolvedTarget) {
              try {
                if (validateTarget(metadata.resolvedTarget).kind === 'local') entry.needsRelink = (await statResult(metadata.resolvedTarget)).status === 'missing';
              } catch { /* Shell namespace targets cannot be checked with filesystem APIs. */ }
            }
          }
        }
      }
      entry.identity = crypto.createHash('sha256').update(identityKey(entry)).digest('hex');
      return entry;
    })).filter(Boolean);
    if (app?.getFileIcon) await primeResourceIcons(entries);
    return mapLimit(entries, 8, async entry => remember(await addIcon(entry)));
  }

  async function icons(values) {
    const entries = validateEntries(values);
    const links = entries.filter(entry => entry.kind !== 'url' && isShortcut(entry.target));
    const resolved = new Map();
    if (links.length) {
      try { for (const item of (await resolveShortcuts(links.map(entry => entry.target))).items || []) if (item.exists && !item.error) resolved.set(canonical(item.path), item); }
      catch { /* Persisted resolved metadata is still useful when WScript is unavailable. */ }
    }
    const fresh = entries.map(entry => {
      const metadata = resolved.get(canonical(entry.target));
      return metadata ? { ...entry, resolvedTarget: metadata.resolvedTarget || '', iconLocation: metadata.iconLocation || '' } : entry;
    });
    await primeResourceIcons(fresh);
    return mapLimit(fresh, 8, async entry => {
      const result = await addIcon(entry);
      return { id: entry.id, ...(result.icon ? { icon: result.icon } : {}), ...(entry.resolvedTarget !== undefined ? { resolvedTarget: entry.resolvedTarget } : {}), ...(entry.iconLocation !== undefined ? { iconLocation: entry.iconLocation } : {}) };
    });
  }

  async function scan() {
    const warnings = new Set();
    let roots = [];
    let locations = [];
    try {
      const response = await runPowerShell('roots');
      roots = response.paths || [];
      locations = response.locations || [];
    }
    catch { warnings.add('无法读取 Windows 桌面与开始菜单目录。'); }
    const paths = await walkShortcuts(roots, warnings);
    const entries = await makeEntries(paths, warnings, locations);
    const unique = new Map();
    for (const entry of entries) { const key = identityKey(entry); if (!unique.has(key)) unique.set(key, entry); }
    return { entries: [...unique.values()], warnings: [...warnings] };
  }

  async function pickEntries(paths) {
    if (!Array.isArray(paths) || paths.length > 500) throw new TypeError('一次最多添加 500 个项目。');
    paths.forEach(validateTarget);
    const warnings = new Set();
    const entries = await makeEntries(paths, warnings);
    if (!entries.length && paths.length) throw new Error([...warnings][0] || '未找到可用的目标。');
    return entries;
  }

  async function launch(value, { admin = false } = {}) {
    const entry = validateEntry(value);
    if (entry.kind === 'url') {
      if (admin) throw new Error('网址不支持管理员启动。');
      await shell.openExternal(entry.target);
    } else if (admin) {
      if (entry.kind === 'folder' || !/\.(exe|lnk)$/i.test(entry.target)) throw new Error('仅程序和程序快捷方式支持管理员启动。');
      await runPowerShell('elevate', { path: entry.target });
    } else {
      if (/\.url$/i.test(entry.target)) {
        const checked = await statResult(entry.target);
        if (checked.status !== 'ok' || !checked.stat.isFile()) throw new Error('系统网络快捷方式已不存在或无法读取。');
      }
      const error = await shell.openPath(entry.target);
      if (error) throw new Error('无法打开该项目，请检查目标是否仍然存在。');
    }
    return { opened: true };
  }

  async function reveal(value) {
    const entry = validateEntry(value);
    if (entry.kind === 'url') throw new Error('网址没有本地文件位置。');
    let target = entry.target;
    if (isShortcut(target)) {
      try {
        const item = (await runPowerShell('resolve', { paths: [target] })).items?.[0];
        if (item?.resolvedTarget && validateTarget(item.resolvedTarget).kind === 'local' && (await statResult(item.resolvedTarget)).status === 'ok') target = item.resolvedTarget;
      } catch { /* Show the .lnk when its shell target has no filesystem path. */ }
    }
    shell.showItemInFolder(target);
    return { revealed: true };
  }

  async function inspect(values) {
    const entries = validateEntries(values);
    const links = entries.filter(entry => entry.kind === 'file' && isShortcut(entry.target));
    const resolved = new Map();
    if (links.length) {
      try { for (const item of (await resolveShortcuts(links.map(entry => entry.target))).items || []) resolved.set(canonical(item.path), item); }
      catch { /* Each item is still checked for existence below. */ }
    }
    const results = await mapLimit(entries, 8, async entry => {
      if (entry.kind === 'url') return { id: entry.id, status: 'unverified', reason: '网址格式有效；未联网验证可用性。' };
      const ownStatus = await statResult(entry.target);
      if (ownStatus.status !== 'ok') return { id: entry.id, status: ownStatus.status, reason: ownStatus.status === 'missing' ? '目标文件或快捷方式已不存在。' : '没有足够权限验证此目标。' };
      if (/\.url$/i.test(entry.target)) return { id: entry.id, status: 'unverified', reason: '系统网络快捷方式存在；目标由 Windows 处理，未验证协议应用是否可用。' };
      if (isShortcut(entry.target)) {
        const metadata = resolved.get(canonical(entry.target));
        if (!metadata || metadata.error) return { id: entry.id, status: 'unverified', reason: '快捷方式存在，系统应用或特殊目标无法直接检查。' };
        const shortcutMetadata = { resolvedTarget: metadata.resolvedTarget || '', arguments: metadata.arguments || '', iconLocation: metadata.iconLocation || '', workingDirectory: metadata.workingDirectory || '', shortcutName: entry.shortcutName || path.win32.basename(entry.target, '.lnk') };
        const fresh = { ...entry, ...shortcutMetadata };
        remember(fresh);
        if (!metadata.resolvedTarget) return { id: entry.id, status: 'unverified', reason: '快捷方式存在，系统应用或特殊目标无法直接检查。', ...shortcutMetadata };
        try {
          if (validateTarget(metadata.resolvedTarget).kind !== 'local') throw new Error('special target');
        } catch { return { id: entry.id, status: 'unverified', reason: '快捷方式指向 Windows 特殊目标。', ...shortcutMetadata }; }
        const targetStatus = await statResult(metadata.resolvedTarget);
        return { id: entry.id, status: targetStatus.status, reason: targetStatus.status === 'missing' ? '快捷方式仍在，但它指向的程序已不存在。' : targetStatus.status === 'ok' ? '快捷方式与目标均存在。' : '目标存在性无法验证。', ...shortcutMetadata };
      }
      return { id: entry.id, status: 'ok', reason: '目标存在。' };
    });
    return { results, checkedAt: new Date().toISOString() };
  }

  async function installedCandidates(entries) {
    const response = await runPowerShell('installed');
    const candidates = [];
    const wanted = new Set(entries.map(entry => basename(entry.resolvedTarget || (/\.exe$/i.test(entry.target) ? entry.target : ''))).filter(Boolean));
    const add = async (target, name) => {
      try {
        if (!wanted.has(basename(target)) || validateTarget(target).kind !== 'local' || (await statResult(target)).status !== 'ok') return;
        candidates.push({ name, shortcutName: name, target, resolvedTarget: target, arguments: '', kind: 'file' });
      } catch { }
    };
    for (const item of response.items || []) await add(item.path, item.name);
    const queue = (response.programRoots || []).map(target => ({ target, depth: 0 }));
    let visited = 0;
    while (queue.length && visited < 1500 && wanted.size) {
      const { target, depth } = queue.shift();
      visited++;
      let children;
      try { children = await fs.readdir(target, { withFileTypes: true }); } catch { continue; }
      for (const child of children) {
        const itemPath = path.join(target, child.name);
        if (child.isDirectory() && !child.isSymbolicLink() && depth < 2) queue.push({ target: itemPath, depth: depth + 1 });
        else if (child.isFile() && wanted.has(child.name.toLowerCase())) await add(itemPath, path.win32.basename(child.name, '.exe'));
      }
    }
    return candidates;
  }

  async function repair(values) {
    const entries = validateEntries(values).map(entry => ({ ...(knownEntries.get(canonical(entry.target)) || {}), ...entry }));
    const report = await inspect(entries);
    const missingIds = new Set(report.results.filter(result => result.status === 'missing').map(result => result.id));
    const missing = entries.filter(entry => missingIds.has(entry.id));
    if (!missing.length) return { repairs: [], unresolved: report.results.filter(result => result.status !== 'ok') };
    const refreshed = await scan();
    let installed = [];
    try { installed = await installedCandidates(missing); } catch { }
    const candidates = [...refreshed.entries, ...installed];
    const repairs = [];
    const unresolved = [];
    for (const entry of missing) {
      const candidate = chooseRepairCandidate(entry, candidates);
      if (candidate) {
        repairs.push({ id: entry.id, target: candidate.target, resolvedTarget: candidate.resolvedTarget || candidate.target, arguments: candidate.arguments || '', iconLocation: candidate.iconLocation || '', workingDirectory: candidate.workingDirectory || '', shortcutName: candidate.shortcutName || candidate.name, needsRelink: false, ...(candidate.icon ? { icon: candidate.icon } : {}) });
      } else unresolved.push({ id: entry.id, status: 'missing', reason: '未找到唯一且可确认的同一应用，请手动重新关联。' });
    }
    unresolved.push(...report.results.filter(result => result.status === 'unverified'));
    return { repairs, unresolved };
  }

  return { scan, pickEntries, launch, reveal, inspect, repair, icons };
}

module.exports = { createShortcutService, createShortcutResolver, validateTarget, validateEntry, validateEntries, identityKey, shortcutSource, parseIconLocation, chooseRepairCandidate, runPowerShell };
