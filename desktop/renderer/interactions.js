// Native launcher UI; layout is restored before the first visible frame.
const appById = new Map(apps.map(app => [app.id, app]));
const defaultSettings = { iconSize:54,spacing:19,textSize:12,blur:18,pigTransparency:0,speed:100,merge:58,showNames:true,textColor:'auto',cover:'mosaic',alwaysOnTop:true,mascot:'pig',launchAtLogin:false,autoRepair:true,backdropMode:'snapshot' };
let settings = { ...defaultSettings };
let items = [];
let opened = false;
let openRequested = false;
let currentGroup = null;
let coverStyle = settings.cover;
let drag = null;
let motionVersion = 0;
let toastTimer;
let suppressClickUntil = 0;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const grid = document.getElementById('grid');
const launcher = document.getElementById('launcher');
const trigger = document.getElementById('trigger');
const search = document.getElementById('search');
const dialog = document.getElementById('importDialog');
const groupHeading = document.getElementById('groupHeading');
const groupName = document.getElementById('groupName');
const hint = document.getElementById('dropHint');
const settingsDialog = document.getElementById('settingsDialog');
const settingsButton = document.getElementById('settingsButton');
const regionFrost = document.getElementById('regionFrost');
const toolbar = document.querySelector('.toolbar');
const contextMenu = document.getElementById('contextMenu');
const clearSearch = document.getElementById('clearSearch');
const shortcutDetails = document.getElementById('shortcutDetails');
let contextAnchor = null;

function sanitizeSettings(value) {
  const result = { ...defaultSettings };
  if (!value || typeof value !== 'object') return result;
  const limits = {iconSize:[36,80],spacing:[8,36],textSize:[10,16],blur:[0,30],pigTransparency:[0,100],speed:[70,150],merge:[45,85]};
  for (const [key, [min,max]] of Object.entries(limits)) {
    if (typeof value[key] === 'number' && Number.isFinite(value[key])) result[key] = Math.max(min,Math.min(max,Math.round(value[key])));
  }
  if (typeof value.showNames === 'boolean') result.showNames = value.showNames;
  for (const key of ['alwaysOnTop','launchAtLogin','autoRepair']) if (typeof value[key] === 'boolean') result[key] = value[key];
  if (['pig','rabbit','cat','bear','duck','panda','fox'].includes(value.mascot)) result.mascot = value.mascot;
  if (['auto','light','dark'].includes(value.textColor)) result.textColor = value.textColor;
  if (['mosaic','stack'].includes(value.cover)) result.cover = value.cover;
  if (['snapshot','native'].includes(value.backdropMode)) result.backdropMode = value.backdropMode;
  return result;
}
function saveSettings() { queueNativeSave(true); }
function layoutGrid() {
  const narrow = innerWidth < 560;
  const left = narrow ? 16 : innerWidth < 850 ? 35 : 44;
  const cell = Math.max(settings.iconSize + 22, narrow ? 76 : 100);
  const available = innerWidth - left - 24 - 12;
  const columns = Math.max(1, Math.min(6, Math.floor((available + settings.spacing) / (cell + settings.spacing))));
  document.documentElement.style.setProperty('--cell-width', cell + 'px');
  document.documentElement.style.setProperty('--columns', columns);
  grid.style.width = (columns * cell + (columns - 1) * settings.spacing + 24) + 'px';
}
function applySettings() {
  const style = document.documentElement.style;
  style.setProperty('--icon-size', settings.iconSize + 'px');
  style.setProperty('--spacing', settings.spacing + 'px');
  style.setProperty('--label-size', settings.textSize + 'px');
  style.setProperty('--blur', settings.blur + 'px');
  style.setProperty('--pig-opacity', 1 - settings.pigTransparency / 100);
  const lightText = settings.textColor !== 'dark';
  style.setProperty('--foreground', lightText ? '#f6f9f8' : '#18332c');
  style.setProperty('--text-shadow', lightText ? '0 1px 2px #07141ab0' : '0 1px 2px #ffffffb0');
  launcher.classList.toggle('hide-names', !settings.showNames);
  coverStyle = settings.cover;
  layoutGrid();
  syncSettingsControls();
  updateFrostBounds();
  applyMascot();
}
function syncSettingsControls() {
  for (const input of settingsDialog.querySelectorAll('[data-setting]')) {
    const key = input.dataset.setting;
    if (input.type === 'checkbox') input.checked = settings[key];
    else input.value = settings[key];
    const output = settingsDialog.querySelector(`[data-output="${key}"]`);
    if (output) output.value = settings[key] + (['speed','merge','pigTransparency'].includes(key) ? '%' : ' px');
  }
  syncBackdropModeControls();
}
function frostBounds(toolbarBox, gridBox, width, height) {
  return {
    width:Math.min(width, Math.max(toolbarBox.right + 36, gridBox.right + 32)),
    height:Math.min(height, Math.max(toolbarBox.bottom + 32, gridBox.bottom + 36))
  };
}
function settingsPanelBounds(frostRight,viewportWidth) {
  const margin=14,width=Math.min(310,Math.max(0,viewportWidth-margin*2));
  return {left:Math.max(margin,Math.min(frostRight+12,viewportWidth-margin-width)),top:48,width};
}
function positionSettingsPanel() {
  // Use layout bounds so the frost entrance's scale does not move the panel.
  const right=(regionFrost.offsetLeft || 0)+(parseFloat(regionFrost.style.width) || 0);
  const bounds=settingsPanelBounds(right,innerWidth);
  settingsDialog.style.left=bounds.left+'px';
  settingsDialog.style.top=bounds.top+'px';
  settingsDialog.style.width=bounds.width+'px';
}
function updateFrostBounds() {
  const bounds = frostBounds(toolbar.getBoundingClientRect(),grid.getBoundingClientRect(),innerWidth,innerHeight);
  regionFrost.style.width = bounds.width + 'px';
  regionFrost.style.height = bounds.height + 'px';
  positionSettingsPanel();
  if(typeof sendNativeFrostArea==='function')sendNativeFrostArea(nativeFrostVisible);
}
function animateFrost(show) {
  nativeFrostVisible=show;
  sendNativeFrostArea(show,show?420:240);
  const native=backdropStatus.effective==='native';
  const hidden = { opacity:0,backdropFilter:'blur(0px)',transform:'scale(.97)' };
  const visible = { opacity:1,backdropFilter:native?'none':`blur(${settings.blur}px)`,transform:'scale(1)' };
  return animate(regionFrost, show ? [hidden,visible] : [visible,hidden], {
    duration:420,fill:show ? 'backwards' : 'forwards'
  });
}

function nameOf(item) {
  return item.type === 'group' ? item.name : appById.get(item.id)?.name || '失去目标的入口';
}
function childrenOf(item) {
  return item.type === 'group' ? item.children : [item];
}
function classifyDrop(dx, dy, allowMerge, size = 54, threshold = .58) {
  if (Math.hypot(dx, dy) > size * 1.25) return null;
  const overlap = Math.max(0, size - Math.abs(dx)) * Math.max(0, size - Math.abs(dy)) / (size * size);
  return allowMerge && overlap >= threshold ? 'merge' : 'swap';
}
function swapOffset(sourceX, sourceY, targetX, targetY, size) {
  const dx = sourceX - targetX, dy = sourceY - targetY;
  const distance = Math.hypot(dx, dy);
  const amount = Math.min(size * .28, distance * .18);
  return distance ? { x:dx / distance * amount, y:dy / distance * amount } : {x:0,y:0};
}
function applyDrop(list, source, target, mode) {
  const from = list.indexOf(source), to = list.indexOf(target);
  if (from < 0 || to < 0 || from === to || !mode) return source;
  if (mode === 'swap') {
    [list[from], list[to]] = [list[to], list[from]];
    return source;
  }
  const combined = [...childrenOf(target), ...childrenOf(source)];
  const group = target.type === 'group' ? target : {
    id: 'group-' + crypto.randomUUID(), type: 'group', name: '新分组', children: []
  };
  group.children = combined;
  list[to] = group;
  list.splice(from, 1);
  return group;
}
function currentItems() {
  return currentGroup ? currentGroup.children : items;
}
function iconOf(item) {
  if (item.type === 'app') return appIcon(item);
  const cover = document.createElement('span');
  cover.className = 'group-cover ' + (coverStyle === 'stack' ? 'stack' : '');
  const count = coverStyle === 'stack' ? 3 : 4;
  cover.innerHTML = item.children.slice(0, count).map((app, index) =>
    appIcon(app).replace('class="app-icon"', `class="app-icon" style="--i:${index}"`)
  ).join('');
  if (!item.children.length) cover.innerHTML = icons.folder;
  return cover.outerHTML;
}
function animate(element, frames, options = {}) {
  return element.animate(frames, {
    easing: 'cubic-bezier(.2,.8,.2,1)',
    ...options,
    duration: reduceMotion.matches ? 1 : (options.duration ?? 360) * 100 / settings.speed,
    delay: reduceMotion.matches ? 0 : (options.delay ?? 0) * 100 / settings.speed
  });
}
function capturePositions() {
  return new Map([...grid.querySelectorAll('.app')].map(el => {
    const rect = el.getBoundingClientRect();
    if (!el.classList.contains('swap-target')) return [el.dataset.id, rect];
    // Begin the release animation at the visible nudge, not the underlying slot.
    const icon = el.querySelector('.icon-surface').getBoundingClientRect();
    const offsetX = icon.left + icon.width / 2 - (rect.left + rect.width / 2);
    return [el.dataset.id, {
      left: rect.left + offsetX,
      top: icon.top
    }];
  }));
}
function render(before = null, flyingId = null) {
  normalizeGroups();
  hideContextMenu();
  clearSearch.hidden = !search.value;
  grid.replaceChildren();
  launcher.classList.toggle('group-open', !!currentGroup);
  groupHeading.hidden = !currentGroup;
  if (currentGroup) syncGroupTitle();
  const query = search.value.trim().toLowerCase();
  const visible = searchItems(query);
  visible.forEach(item => {
    const cell = document.createElement('div');
    cell.className = 'app';
    cell.dataset.id = item.id;
    cell.setAttribute('role', 'button');
    cell.tabIndex = 0;
    cell.setAttribute('aria-label', nameOf(item));
    cell.title = item.type === 'group' ? `${item.name} · ${item.children.length} 个应用` : nameOf(item);
    cell.innerHTML = `<span class="icon-surface">${iconOf(item)}</span><span class="app-label"><span class="label-text"></span></span>`;
    cell.querySelector('.label-text').textContent = nameOf(item);
    const activate = () => {
      if (performance.now() < suppressClickUntil) return;
      activateItem(item);
    };
    cell.addEventListener('click', activate);
    cell.addEventListener('contextmenu', event => {
      event.preventDefault();
      event.stopPropagation();
      showContextMenu(item,cell,event.clientX,event.clientY);
    });
    cell.addEventListener('keydown', event => {
      if (event.target !== cell) return;
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault();
        const box = cell.getBoundingClientRect();
        showContextMenu(item,cell,box.left + box.width / 2,box.bottom);
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); }
      if (event.altKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
        event.preventDefault();
        if (query) { notify('清除搜索后可调整顺序');return; }
        const list = currentItems();
        const from = list.indexOf(item);
        const to = from + (event.key === 'ArrowLeft' ? -1 : 1);
        if (to < 0 || to >= list.length) return;
        const positions = capturePositions();
        [list[from], list[to]] = [list[to], list[from]];
        render(positions);
        [...grid.children].find(el => el.dataset.id === item.id)?.focus();
      }
    });
    cell.addEventListener('pointerdown', event => beginDrag(event, item, cell));
    if (item.id === flyingId) cell.style.opacity = '0';
    grid.append(cell);
  });
  if (!visible.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = query ? '没有匹配的项目，试试名称、拼音或简称' : '点击顶部 ＋ 添加应用';
    grid.append(empty);
  }
  if (before) {
    for (const cell of grid.querySelectorAll('.app')) {
      const old = before.get(cell.dataset.id);
      if (!old || cell.dataset.id === flyingId) continue;
      const next = cell.getBoundingClientRect();
      const x = old.left - next.left, y = old.top - next.top;
      if (x || y) animate(cell, [{ transform: `translate(${x}px,${y}px)` }, { transform: 'translate(0,0)' }], { duration: 420 });
    }
  }
  updateGuide();
  updateFrostBounds();
  persistLayout();
  refreshRepairStatus();
}
async function activateItem(item,admin=false) {
  if(item.type==='group') {
    currentGroup=item;resetSearch();render();playEntrance();animateGroupTitle();return;
  }
  const app=appById.get(item.id);
  if(!app){openShortcutRepair(item.id);return;}
  try {await window.corner.launch(app,{admin});await setOpen(false);}
  catch(error){notify('无法打开：'+error.message,5000);await inspectShortcuts(false);}
}
function removeItem(item) {
  const owner = ownerOf(item);
  const list = owner ? owner.children : items;
  const index = list.indexOf(item);
  if (index < 0) return;
  const positions = capturePositions();
  list.splice(index,1);
  if (owner) items.push(item);
  else {
    const retained=new Set(items.flatMap(childrenOf).map(entry=>entry.id));
    customApps=customApps.filter(app=>retained.has(app.id));
    for(const id of appById.keys())if(!retained.has(id))appById.delete(id);
    aliases=Object.fromEntries(Object.entries(aliases).filter(([id])=>retained.has(id)));
  }
  const previousGroup = currentGroup;
  normalizeGroups();render(previousGroup && !currentGroup ? null : positions);
  if (previousGroup && !currentGroup) playEntrance();
}
function dissolveGroup(group) {
  const index = items.indexOf(group);
  if (index < 0) return;
  items.splice(index,1,...group.children);
  if (currentGroup === group) currentGroup = null;
  render();playEntrance();
}
function hideContextMenu(restoreFocus = false) {
  contextMenu.hidden = true;
  if (restoreFocus && contextAnchor?.isConnected) contextAnchor.focus({preventScroll:true});
  contextAnchor = null;
}
async function nativeSystemAction(action,item) {
  if(action==='admin'){await activateItem(item,true);return;}
  try {await window.corner.reveal(appById.get(item.id));}
  catch(error){notify('无法打开文件位置：'+error.message,5000);}
}
function showShortcutDetails(item) {
  const app = appById.get(item.id);
  if (!app) { openShortcutRepair(item.id);return; }
  detailItem = item;
  document.getElementById('detailName').textContent = nameOf(item);
  document.getElementById('detailSource').textContent = [app.target,app.resolvedTarget && app.resolvedTarget !== app.target ? '指向：'+app.resolvedTarget : '',app.arguments ? '参数：'+app.arguments : ''].filter(Boolean).join('\n');
  document.getElementById('detailGroup').textContent = ownerOf(item)?.name || '主界面';
  document.getElementById('detailAlias').value = aliases[item.id] || '';
  document.getElementById('detailNote').textContent = app.kind === 'url' ? '使用默认浏览器打开，支持搜索简称。' : '右键可启动、打开文件位置或重新绑定目标。';
  setModalOpen(shortcutDetails,true);
}
function showContextMenu(item,cell,x,y) {
  if (drag) finishDrag(true);
  contextAnchor = cell;
  contextMenu.replaceChildren();
  const kind = appById.get(item.id)?.kind;
  const actions = [{ label:item.type === 'group' ? '打开分组' : kind ? '打开' : '启动应用',run:() => activateItem(item) }];
  if (item.type === 'group') {
    actions.push({label:'重命名分组',run:() => { activateItem(item);groupName.focus();groupName.select(); }});
    actions.push({label:'解散分组',run:() => dissolveGroup(item)});
  } else {
    if (!kind || kind === 'file') actions.push({label:'以管理员身份运行',run:() => nativeSystemAction('admin',item)});
    if (kind !== 'url') actions.push({label:'打开文件位置',run:() => nativeSystemAction('location',item)});
    actions.push({label:'属性与搜索简称',run:() => showShortcutDetails(item)});
    if (kind || !appById.has(item.id)) actions.push({label:'重新绑定目标',run:() => openShortcutRepair(item.id)});
  }
  actions.push({label:ownerOf(item) ? '移出分组' : '从启动器移除',remove:true,run:() => removeItem(item)});
  for (const action of actions) {
    const button = document.createElement('button');
    button.setAttribute('role','menuitem');
    button.textContent = action.label;
    if (action.remove) button.className = 'menu-remove';
    button.onclick = event => {
      event.stopPropagation();
      hideContextMenu();action.run();
    };
    contextMenu.append(button);
  }
  contextMenu.hidden = false;
  const box = contextMenu.getBoundingClientRect();
  contextMenu.style.left = Math.max(8,Math.min(x,innerWidth-box.width-8)) + 'px';
  contextMenu.style.top = Math.max(8,Math.min(y,innerHeight-box.height-8)) + 'px';
  animate(contextMenu,[{opacity:0,transform:'translateY(-4px)'},{opacity:1,transform:'none'}],{duration:140});
  contextMenu.querySelector('button').focus({preventScroll:true});
}
function playEntrance() {
  for (const [index, cell] of [...grid.querySelectorAll('.app')].entries()) {
    animate(cell, [
      { opacity: 0, transform: 'translate(-10px,-12px) scale(.72)' },
      { opacity: 1, transform: 'translate(0,2px) scale(1.025)', offset: .75 },
      { opacity: 1, transform: 'translate(0,0) scale(1)' }
    ], { duration: 390, delay: Math.min(index * 18, 150), fill: 'backwards' });
  }
}
async function setOpen(value) {
  if(!nativeReady)return;
  openRequested=value;
  const version=++motionVersion;
  let backdropReply=null;
  hideContextMenu();
  if(drag)finishDrag(true);
  if(value) {
    beginBackdropOpening();
    try {
      backdropReply=await window.corner.setExpanded(true);
      if(version!==motionVersion)return;
    } catch(error) {openRequested=opened;notify('无法展开启动器：'+error.message,5000);return;}
    if(!opened){currentGroup=null;resetSearch();}
  } else {stopBackdropUpdates();setSettingsOpen(false);cancelSearch();}
  opened=value;
  trigger.setAttribute('aria-expanded',String(value));
  launcher.inert=!value;
  launcher.classList.remove('closed','closing');
  for(const animation of launcher.getAnimations({subtree:true}))animation.cancel();
  updateGuide();
  if(value) {
    applySettings();render();playEntrance();
    animate(toolbar,[{opacity:0,transform:'translateX(-8px)'},{opacity:1,transform:'none'}]);
    animateFrost(true);search.focus({preventScroll:true});
    acceptBackdropGeneration(backdropReply);return;
  }
  launcher.classList.add('closing');
  const closingDialogs=[...document.querySelectorAll('dialog[open]')].filter(panel=>panel!==settingsDialog).map(panel=>setModalOpen(panel,false));
  const cells=[...grid.querySelectorAll('.app')];
  const animations=cells.map((cell,index)=>animate(cell,[{opacity:1,transform:'translate(0,0) scale(1)'},{opacity:0,transform:'translate(-15px,-18px) scale(.65)'}],{duration:260,delay:Math.min((cells.length-1-index)*17,140),fill:'forwards'}));
  animations.push(animate(toolbar,[{opacity:1},{opacity:0,transform:'translateX(-8px)'}],{duration:240,fill:'forwards'}));
  animations.push(animateFrost(false));
  if(currentGroup)animations.push(animate(groupHeading,[{opacity:1},{opacity:0}],{duration:220,fill:'forwards'}));
  await Promise.allSettled([...animations.map(animation=>animation.finished),...closingDialogs]);
  if(version!==motionVersion || opened)return;
  launcher.classList.add('closed');
  try {await window.corner.setExpanded(false);if(version===motionVersion)clearBackdrop();}
  catch(error){notify('无法收起启动器：'+error.message,5000);}
}
function updateGuide() {
  document.getElementById('guide').textContent = !opened ? '点击左上角小猪展开应用' :
    '直接拖动 · 目标让位时交换 · 目标缩小时成组';
}
function notify(message,duration = 2300) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), duration);
}
function beginDrag(event, item, cell) {
  if (event.button !== 0 || drag) return;
  if (search.value.trim()) return;
  hideContextMenu();
  event.preventDefault();
  for (const animation of grid.getAnimations({ subtree:true })) animation.finish();
  const box = cell.getBoundingClientRect();
  cell.classList.add('pressed');
  cell.setPointerCapture(event.pointerId);
  drag = {
    item, cell, pointerId: event.pointerId, box, startX: event.clientX, startY: event.clientY,
    targetX: box.left, targetY: box.top, x: box.left, y: box.top, vx: 0, vy: 0,
    lastTime: performance.now(), lastPointerTime: performance.now(), lastPointerX: event.clientX,
    lastPointerY: event.clientY, pointerVx: 0, pointerVy: 0, stretch: 0, targetStretch: 0,
    angle: 0, started: false, target: null, mode: null, ghost: null, frame: 0,
    size:settings.iconSize
  };
  cell.addEventListener('pointermove', moveDrag);
  cell.addEventListener('pointerup', releaseDrag);
  cell.addEventListener('pointercancel', cancelDrag);
  cell.addEventListener('lostpointercapture', cancelDrag);
}
function moveDrag(event) {
  const d = drag;
  if (!d || event.pointerId !== d.pointerId) return;
  const dx = event.clientX - d.startX, dy = event.clientY - d.startY;
  if (!d.started && Math.hypot(dx, dy) < 4) return;
  event.preventDefault();
  if (!d.started) {
    d.started = true;
    d.ghost = d.cell.cloneNode(true);
    d.ghost.classList.remove('pressed');
    d.ghost.classList.add('drag-ghost');
    d.ghost.classList.toggle('hide-names', !settings.showNames);
    d.ghost.removeAttribute('tabindex');
    d.ghost.setAttribute('aria-hidden', 'true');
    d.ghost.style.width = d.box.width + 'px';
    d.ghost.style.transform = `translate3d(${d.x}px,${d.y}px,0)`;
    document.body.append(d.ghost);
    d.cell.classList.add('drag-source');
    d.frame = requestAnimationFrame(dragFrame);
  }
  const now = performance.now();
  const dt = Math.max(8, now - d.lastPointerTime);
  const vx = (event.clientX - d.lastPointerX) / dt;
  const vy = (event.clientY - d.lastPointerY) / dt;
  const acceleration = Math.hypot(vx - d.pointerVx, vy - d.pointerVy) / dt;
  d.targetStretch = Math.min(.13, acceleration * .65 + Math.hypot(vx, vy) * .018);
  if (Math.hypot(vx, vy) > .06) d.angle = Math.atan2(vy, vx);
  d.pointerVx = vx; d.pointerVy = vy;
  d.lastPointerTime = now; d.lastPointerX = event.clientX; d.lastPointerY = event.clientY;
  d.targetX = d.box.left + dx; d.targetY = d.box.top + dy;
  updateDropTarget(d);
}
function dragFrame(now) {
  const d = drag;
  if (!d?.started) return;
  const dt = Math.min(.025, Math.max(.001, (now - d.lastTime) / 1000));
  d.lastTime = now;
  // A damped spring follows the pointer. Stretch is capped so targets stay readable.
  d.vx += ((d.targetX - d.x) * 1100 - d.vx * 57) * dt;
  d.vy += ((d.targetY - d.y) * 1100 - d.vy * 57) * dt;
  d.x += d.vx * dt; d.y += d.vy * dt;
  if (now - d.lastPointerTime > 45) d.targetStretch *= .82;
  d.stretch += (d.targetStretch - d.stretch) * .25;
  const stretch = reduceMotion.matches ? 0 : d.stretch;
  d.ghost.style.transform = `translate3d(${d.x}px,${d.y}px,0)`;
  d.ghost.querySelector('.icon-surface').style.transform =
    `rotate(${d.angle}rad) scale(${.95 + stretch},${.95 - stretch * .6}) rotate(${-d.angle}rad)`;
  d.frame = requestAnimationFrame(dragFrame);
}
function updateDropTarget(d) {
  const x = d.targetX + d.box.width / 2;
  const y = d.targetY + d.size / 2;
  let closest = null;
  for (const cell of grid.querySelectorAll('.app')) {
    if (cell.dataset.id === d.item.id) continue;
    // Hit testing uses the stable grid cell, never the animated icon inside it.
    const rect = cell.getBoundingClientRect();
    const cx = rect.left + rect.width / 2, cy = rect.top + d.size / 2;
    const distance = Math.hypot(x - cx, y - cy);
    const mode = classifyDrop(x - cx, y - cy, !currentGroup, d.size, settings.merge / 100);
    if (!mode || (closest && distance >= closest.distance)) continue;
    closest = { cell, distance, mode, cx, cy };
  }
  d.target = closest ? currentItems().find(item => item.id === closest.cell.dataset.id) : null;
  d.mode = closest?.mode ?? null;
  for (const cell of grid.querySelectorAll('.app')) {
    const isTarget = cell === closest?.cell;
    cell.classList.toggle('swap-target', isTarget && d.mode === 'swap');
    cell.classList.toggle('merge-target', isTarget && d.mode === 'merge');
  }
  hint.hidden = !closest;
  if (!closest) return;
  const offset = swapOffset(d.box.left + d.box.width / 2, d.box.top + d.size / 2, closest.cx, closest.cy, d.size);
  closest.cell.style.setProperty('--swap-x', offset.x + 'px');
  closest.cell.style.setProperty('--swap-y', offset.y + 'px');
  hint.textContent = d.mode === 'merge' ? (d.target.type === 'group' ? '松开加入组' : '松开成组') : '松开两两换位';
  hint.style.left = (closest.cell.getBoundingClientRect().left - 4) + 'px';
  hint.style.top = (closest.cell.getBoundingClientRect().bottom + 3) + 'px';
}
function releaseDrag(event) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  if (drag.started) moveDrag(event);
  finishDrag(false);
}
function cancelDrag() { finishDrag(true); }
function normalizeGroups() {
  items = items.flatMap(item => {
    if (item.type !== 'group' || item.children.length > 1) return [item];
    if (currentGroup === item) { currentGroup = null;resetSearch(); }
    return item.children;
  });
}
async function finishDrag(cancelled) {
  const d = drag;
  if (!d) return;
  drag = null;
  cancelAnimationFrame(d.frame);
  d.cell.removeEventListener('pointermove', moveDrag);
  d.cell.removeEventListener('pointerup', releaseDrag);
  d.cell.removeEventListener('pointercancel', cancelDrag);
  d.cell.removeEventListener('lostpointercapture', cancelDrag);
  if (d.cell.hasPointerCapture(d.pointerId)) d.cell.releasePointerCapture(d.pointerId);
  d.cell.classList.remove('pressed', 'drag-source');
  hint.hidden = true;
  const before = capturePositions();
  grid.querySelectorAll('.swap-target,.merge-target').forEach(cell => cell.classList.remove('swap-target', 'merge-target'));
  if (!d.started) return;
  suppressClickUntil = performance.now() + 500;
  let landingId = d.item.id;
  let merged = false;
  if (!cancelled && d.target) {
    landingId = applyDrop(currentItems(), d.item, d.target, d.mode).id;
    merged = d.mode === 'merge';
  }
  render(before, merged ? null : landingId);
  const destination = [...grid.querySelectorAll('.app')].find(cell => cell.dataset.id === landingId);
  if (destination) {
    const rect = destination.getBoundingClientRect();
    const flight = animate(d.ghost, [
      { transform: `translate3d(${d.x}px,${d.y}px,0) scale(1)`, opacity: 1 },
      { transform: `translate3d(${rect.left}px,${rect.top}px,0) scale(${merged ? .55 : 1})`, opacity: merged ? 0 : 1 }
    ], { duration: 380, fill: 'forwards' });
    animate(d.ghost.querySelector('.icon-surface'), [
      { transform: d.ghost.querySelector('.icon-surface').style.transform },
      { transform: 'scale(1)' }
    ], { duration: 300 });
    await flight.finished.catch(() => {});
    destination.style.opacity = '';
    if (merged && destination.isConnected) animate(destination.querySelector('.icon-surface'), [
      { transform: 'scale(.91)' }, { transform: 'scale(1.07)', offset: .65 }, { transform: 'scale(1)' }
    ]);
  }
  d.ghost.remove();
}

trigger.onclick = () => setOpen(!openRequested);
search.oninput = () => render();
clearSearch.onclick = () => { search.value = '';render();search.focus(); };
document.getElementById('detailsClose').onclick = () => setModalOpen(shortcutDetails,false);
settingsButton.onclick = () => {
  hideContextMenu();
  setSettingsOpen(!settingsDesiredOpen);
};
document.getElementById('settingsClose').onclick = () => setSettingsOpen(false);
settingsDialog.addEventListener('input', event => {
  const key = event.target.dataset.setting;
  if (!key) return;
  const before = capturePositions();
  settings[key] = event.target.type === 'checkbox' ? event.target.checked :
    event.target.type === 'range' ? Number(event.target.value) : event.target.value;
  settings = sanitizeSettings(settings);
  applySettings();
  if (key === 'cover') render(before);
  saveSettings();
});
document.getElementById('resetSettings').onclick = () => {
  settings = { ...defaultSettings,launchAtLogin:settings.launchAtLogin,autoRepair:settings.autoRepair };
  applySettings();render();saveSettings();
};
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.isComposing || dialog.open || shortcutDetails.open || repairDialogOpen() || document.getElementById('addDialog').open) return;
  if (!contextMenu.hidden) { event.preventDefault();hideContextMenu(true);return; }
  if (drag) { event.preventDefault(); finishDrag(true); return; }
  if (settingsDialog.open) { setSettingsOpen(false);return; }
  setOpen(false);
});
contextMenu.addEventListener('keydown',event => {
  const buttons = [...contextMenu.querySelectorAll('button')];
  const index = buttons.indexOf(document.activeElement);
  if (event.key === 'Tab') { hideContextMenu(true);return; }
  if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return;
  event.preventDefault();
  let next = event.key === 'ArrowUp' ? (index - 1 + buttons.length) % buttons.length : (index + 1) % buttons.length;
  if (event.key === 'Home') next = 0;
  if (event.key === 'End') next = buttons.length - 1;
  buttons[next].focus();
});
document.addEventListener('pointerdown',event => {
  if (!contextMenu.hidden && !event.target.closest('.context-menu')) hideContextMenu();
});
window.addEventListener('blur', () => { hideContextMenu();if (drag) finishDrag(true); });
window.addEventListener('resize', () => { hideContextMenu();if (drag) finishDrag(true);layoutGrid();updateFrostBounds(); });
grid.addEventListener('scroll', () => { hideContextMenu();if (drag) finishDrag(true); }, {passive:true});
document.addEventListener('click', event => {
  if (performance.now() < suppressClickUntil) return;
  // The clicked node can be detached by render() before the event bubbles here.
  const path = event.composedPath();
  if (settingsDialog.open && !path.includes(settingsDialog) && !path.includes(settingsButton)) {
    setSettingsOpen(false);
    return;
  }
  const inside = path.includes(trigger) || path.includes(settingsButton) ||
    path.some(node => node.matches?.('.app,.toolbar,.group-heading,.context-menu,dialog'));
  if (opened && !inside) {
    if (currentGroup) { currentGroup = null;resetSearch();render();playEntrance(); }
    else setOpen(false);
  }
});
const frostResizeObserver = new ResizeObserver(updateFrostBounds);
frostResizeObserver.observe(grid);
frostResizeObserver.observe(toolbar);
