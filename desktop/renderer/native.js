let nativeReady=false;
const nativeIconCache=new Map();
const nativeIconsPending=new Set();
const nativeIconsRefreshed=new Set();
let saveTimer;
let savePreferences=false;
let saveQueue=Promise.resolve();
let scanEntries=[];
let scanSelection=new Set();
let scanPending=false;
let scanVersion=0;
let scanError='';
let backdropGeneration=null;
const earlyBackdropFrames=new Map();
let backdropMotion=null;
let backdropSupport={native:false};
let backdropStatus={requested:'snapshot',effective:'snapshot'};
let nativeFrostVisible=false;
let lastNativeFrostArea=null;

function queueNativeSave(preferences=false) {
  if(!nativeReady)return;
  savePreferences ||= preferences;
  clearTimeout(saveTimer);
  saveTimer=setTimeout(flushNativeSave,160);
}
function flushNativeSave() {
  clearTimeout(saveTimer);
  if(!nativeReady)return saveQueue;
  const state=structuredClone({settings,layout:layoutState()});
  const preferences=savePreferences;savePreferences=false;
  saveQueue=saveQueue.catch(()=>{}).then(async()=>{
    // The main process owns atomic persistence and the OS preferences.
    if(preferences) {
      const applied=await window.corner.setPreferences(state.settings);
      if(applied?.backdropStatus)handleBackdropMode(applied.backdropStatus);
      if(['snapshot','native'].includes(applied?.backdropMode) && applied.backdropMode!==state.settings.backdropMode) {
        if(settings.backdropMode===state.settings.backdropMode)settings.backdropMode=applied.backdropMode;
        state.settings.backdropMode=applied.backdropMode;syncBackdropModeControls();
      }
    }
    await window.corner.save(state);
  }).catch(error=>notify('保存失败：'+error.message+'。可在设置中导出备份。',6500));
  return saveQueue;
}
function applyBackdrop(value) {
  if(!openRequested || backdropStatus.effective==='native' || value?.generation!==backdropGeneration)return;
  const img=document.getElementById('backdropImage');
  const image=value?.image;
  if(typeof image!=='string' || !/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(image) || img.getAttribute('src')===image)return;
  const generation=value.generation;
  backdropMotion?.cancel();backdropMotion=null;
  img.style.opacity='0';
  img.onload=()=>{
    if(!openRequested || backdropStatus.effective==='native' || backdropGeneration!==generation || img.getAttribute('src')!==image)return;
    img.onload=null;img.style.opacity='1';
    const motion=img.animate([{opacity:0},{opacity:1}],{duration:reduceMotion.matches?1:140,easing:'ease-out'});
    backdropMotion=motion;
    motion.finished.catch(()=>{}).then(()=>{if(backdropMotion===motion)backdropMotion=null;});
  };
  img.src=image;
  if(img.complete && img.naturalWidth)img.onload();
}
function clearBackdrop(){
  const img=document.getElementById('backdropImage');
  img.onload=null;backdropMotion?.cancel();backdropMotion=null;
  img.removeAttribute('src');img.style.opacity='0';
}
function beginBackdropOpening(){backdropGeneration=null;earlyBackdropFrames.clear();clearBackdrop();}
function stopBackdropUpdates(){backdropGeneration=null;earlyBackdropFrames.clear();document.getElementById('backdropImage').onload=null;}
function acceptBackdropGeneration(value) {
  if(!openRequested || !Number.isSafeInteger(value?.generation))return;
  if(['snapshot','native'].includes(value.mode) && value.mode!==backdropStatus.effective) {
    handleBackdropMode({requested:settings.backdropMode,effective:value.mode,generation:value.generation});return;
  }
  if(backdropStatus.effective==='native')return;
  backdropGeneration=value.generation;
  const early=earlyBackdropFrames.get(backdropGeneration);
  earlyBackdropFrames.clear();
  applyBackdrop(early || value);
}
function receiveBackdrop(value) {
  if(!openRequested || !Number.isSafeInteger(value?.generation))return;
  if(backdropGeneration===null || backdropStatus.effective==='native' || value.generation>backdropGeneration) {
    earlyBackdropFrames.set(value.generation,value);
    if(earlyBackdropFrames.size>4)earlyBackdropFrames.delete(Math.min(...earlyBackdropFrames.keys()));
    return;
  }
  if(value.generation===backdropGeneration)applyBackdrop(value);
}
function syncBackdropModeControls() {
  const select=document.getElementById('backdropMode'),option=document.getElementById('nativeBackdropOption');
  const note=document.getElementById('backdropModeNote'),blur=document.getElementById('blur'),blurNote=document.getElementById('blurModeNote');
  const native=backdropStatus.effective==='native';
  if(select)select.value=settings.backdropMode || 'snapshot';
  if(option)option.disabled=backdropSupport.native!==true;
  if(blur)blur.disabled=native;
  if(blurNote){blurNote.hidden=!native;blurNote.textContent=native?'原生模式的模糊由 Windows 控制。':'';}
  if(note) {
    if(backdropStatus.requested==='native' && !native) {
      const reason=(backdropStatus.reason || '当前系统暂时无法启用原生磨砂').replace(/原有磨砂/g,'当前磨砂').replace(/[。；，,\s]+$/u,'');
      note.textContent=reason+(/(?:已使用|当前使用)当前磨砂/.test(reason)?'。':'，已使用当前磨砂。');
    }
    else if(backdropSupport.native!==true)note.textContent=(backdropSupport.reason || '此系统不支持 Windows 原生磨砂')+'。当前磨砂仍可正常使用。';
    else if(native)note.textContent='原生效果带有系统色调，边缘逐渐淡出；外观取决于 Windows 11 的透明效果设置。';
    else note.textContent='当前磨砂保留柔和边缘，背景在每次展开时更新。可切换原生模式直接对比。';
  }
  document.documentElement?.classList.toggle('native-frost',native);
}
function sendNativeFrostArea(visible=nativeFrostVisible,duration=0) {
  if(!nativeReady || backdropStatus.effective!=='native' || !window.corner.setFrostArea)return;
  const width=Math.round(parseFloat(regionFrost.style.width) || 0),height=Math.round(parseFloat(regionFrost.style.height) || 0);
  if(width<1 || height<1)return;
  const key=[width,height,!!visible].join('|');
  if(key===lastNativeFrostArea)return;
  lastNativeFrostArea=key;
  const area={width,height,visible:!!visible,duration:reduceMotion.matches?0:Math.round(duration*100/settings.speed)};
  try {Promise.resolve(window.corner.setFrostArea(area)).catch(error=>notify('原生磨砂区域更新失败：'+error.message,4500));}
  catch(error){notify('原生磨砂区域更新失败：'+error.message,4500);}
}
function handleBackdropMode(status) {
  if(!status || !['snapshot','native'].includes(status.effective))return;
  const changed=status.effective!==backdropStatus.effective;
  if(changed && backdropStatus.effective==='native')sendNativeFrostArea(false,0);
  backdropStatus={requested:['snapshot','native'].includes(status.requested)?status.requested:settings.backdropMode,effective:status.effective,...(typeof status.reason==='string'?{reason:status.reason}:{})};
  if(changed)lastNativeFrostArea=null;
  syncBackdropModeControls();
  if(status.effective==='native') {
    if(changed){stopBackdropUpdates();clearBackdrop();}
    nativeFrostVisible=opened && openRequested;
    sendNativeFrostArea(nativeFrostVisible,140);
  } else if(openRequested && Number.isSafeInteger(status.generation) && status.generation!==backdropGeneration) {
    backdropGeneration=null;clearBackdrop();acceptBackdropGeneration(status);
  }
}
function nativeIconKey(entry){return [entry.kind,entry.target,entry.resolvedTarget || '',entry.iconLocation || ''].join('\u0000');}
async function refreshNativeIcons() {
  if(!window.corner.icons)return;
  const entries=[];
  for(const app of customApps) {
    const key=nativeIconKey(app);
    if(app.kind==='url' || nativeIconsPending.has(key) || nativeIconsRefreshed.has(key))continue;
    nativeIconsPending.add(key);entries.push({...app});
  }
  if(!entries.length)return;
  try {
    const results=await window.corner.icons(entries);
    let changed=false,updated=false;
    const hydrated=[];
    for(const result of results || []) {
      const original=entries.find(entry=>entry.id===result.id);
      const app=appById.get(result.id),icon=LauncherData.safeIcon(result.icon);
      if(!original || !app || !icon || app.target!==original.target)continue;
      const metadata=LauncherData.metadata(result);
      const location=app.iconLocation || '',originalLocation=original.iconLocation || '';
      if(location!==originalLocation && location!==(metadata.iconLocation || ''))continue;
      if(metadata.resolvedTarget!==undefined && (app.resolvedTarget || '')!==(original.resolvedTarget || '') && app.resolvedTarget!==metadata.resolvedTarget)continue;
      const previous=LauncherData.safeIcon(nativeIconCache.get(app.target)) || LauncherData.safeIcon(app.icon);
      const patch={icon};
      for(const key of ['resolvedTarget','iconLocation'])if(metadata[key]!==undefined)patch[key]=metadata[key];
      for(const [key,value] of Object.entries(patch))if(app[key]!==value){app[key]=value;updated=true;}
      nativeIconCache.set(app.target,icon);
      nativeIconsRefreshed.add(nativeIconKey(original));
      nativeIconsRefreshed.add(nativeIconKey(app));
      hydrated.push({id:app.id,target:app.target,patch});
      if(previous!==icon)changed=true;
    }
    if(updated) {
      // Icon hydration is not a layout edit and should not consume an undo step.
      if(layoutHistory) {
        const recorded=JSON.parse(layoutHistory.current);
        for(const {id,target,patch} of hydrated) {
          const app=recorded.customApps.find(entry=>entry.id===id && entry.target===target);
          if(app)Object.assign(app,patch);
        }
        layoutHistory.current=JSON.stringify(recorded);
      }
      queueNativeSave();
    }
    if(changed && opened && !drag)render();
  } catch(error){notify('部分图标暂时无法读取：'+error.message,4500);}
  finally {for(const entry of entries)nativeIconsPending.delete(nativeIconKey(entry));}
}
function pickerSource(entry){return /桌面|desktop/i.test(entry.source || '')?'desktop':'startmenu';}
function visibleScanEntries() {
  const query=document.getElementById('importSearch').value.trim();
  const desktop=document.getElementById('sourceDesktop').checked;
  const startmenu=document.getElementById('sourceStartMenu').checked;
  return scanEntries.filter(entry=>(pickerSource(entry)==='desktop'?desktop:startmenu) && LauncherData.matches(entry.name,'',query));
}
function renderScanEntries() {
  const list=document.getElementById('importList');list.replaceChildren();
  const existing=new Set(customApps.filter(app=>items.flatMap(childrenOf).some(item=>item.id===app.id)).map(LauncherData.targetKey));
  const visible=visibleScanEntries();
  for(const entry of visible) {
    const present=existing.has(LauncherData.targetKey(entry));
    const row=document.createElement('label');row.className='import-item';row.title=entry.target;
    const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.value=entry.scanKey;checkbox.checked=present || scanSelection.has(entry.scanKey);checkbox.disabled=present;
    checkbox.onchange=()=>{if(checkbox.checked)scanSelection.add(entry.scanKey);else scanSelection.delete(entry.scanKey);syncScanSelection();};
    const surface=document.createElement('span');
    const icon=LauncherData.safeIcon(entry.icon);
    surface.innerHTML=icon?`<img class="app-icon" src="${icon}" alt="" draggable="false">`:icons[entry.kind] || icons.file;
    const name=document.createElement('span');name.className='entry-name';name.textContent=entry.name;
    const caption=document.createElement('span');caption.className='import-caption';caption.textContent=present?'已添加':pickerSource(entry)==='desktop'?'桌面':'开始菜单';
    row.append(checkbox,surface,name,caption);list.append(row);
  }
  if(!visible.length && !scanPending){const empty=document.createElement('p');empty.textContent=scanEntries.length?'没有匹配的项目':'未找到可导入项目，可以选择文件或文件夹添加。';list.append(empty);}
  syncScanSelection();
}
function syncScanSelection() {
  const button=document.getElementById('confirm');
  button.disabled=scanPending || !scanSelection.size;
  button.textContent=scanSelection.size?`添加 ${scanSelection.size} 个项目`:'添加所选项目';
  if(scanError)document.getElementById('scanStatus').textContent=scanError;
  else if(!scanPending && scanEntries.length)document.getElementById('scanStatus').textContent=`发现 ${scanEntries.length} 个项目 · 当前显示 ${visibleScanEntries().length} 个 · 已选 ${scanSelection.size} 个`;
}
async function scanApplications() {
  const version=++scanVersion;scanPending=true;scanError='';
  document.getElementById('scanAgain').disabled=true;
  document.getElementById('confirm').disabled=true;
  document.getElementById('scanStatus').textContent='正在扫描桌面和开始菜单…';
  document.getElementById('scanWarnings').textContent='';
  try {
    const result=await window.corner.scan();
    if(version!==scanVersion)return;
    const seen=new Set();
    scanEntries=(result.entries || []).filter(entry=>{
      if(!entry || !entry.name || !entry.target || !['file','folder','url'].includes(entry.kind))return false;
      const key=LauncherData.targetKey(entry);if(seen.has(key))return false;seen.add(key);return true;
    }).map((entry,index)=>({...entry,scanKey:String(index)}));
    scanSelection.clear();
    document.getElementById('scanWarnings').textContent=(result.warnings || []).map(warning=>typeof warning==='string'?warning:warning.message || warning.reason || '').filter(Boolean).join('\n');
    document.getElementById('scanStatus').textContent=scanEntries.length?`发现 ${scanEntries.length} 个项目，请勾选需要添加的应用`:'扫描完成，未找到可导入项目';
  } catch(error) {
    if(version!==scanVersion)return;
    scanError='扫描失败：'+error.message+'。可点击“重新扫描”，或使用文件选择器。';
  } finally {
    if(version===scanVersion){scanPending=false;document.getElementById('scanAgain').disabled=false;renderScanEntries();}
  }
}
async function openAppPicker() {
  hideContextMenu();setSettingsOpen(false);
  await setModalOpen(dialog,true);
  scanSelection.clear();renderScanEntries();await scanApplications();
}
function setupNativePicker() {
  document.getElementById('scanAgain').onclick=scanApplications;
  document.getElementById('importSearch').oninput=renderScanEntries;
  document.getElementById('sourceDesktop').onchange=renderScanEntries;
  document.getElementById('sourceStartMenu').onchange=renderScanEntries;
  document.getElementById('selectAll').onclick=()=>{
    const existing=new Set(customApps.filter(app=>items.flatMap(childrenOf).some(item=>item.id===app.id)).map(LauncherData.targetKey));
    for(const entry of visibleScanEntries())if(!existing.has(LauncherData.targetKey(entry)))scanSelection.add(entry.scanKey);
    renderScanEntries();
  };
  document.getElementById('selectNone').onclick=()=>{scanSelection.clear();renderScanEntries();};
  document.getElementById('cancel').onclick=document.getElementById('cancelX').onclick=()=>setModalOpen(dialog,false);
  document.getElementById('confirm').onclick=async()=>{
    try {addEntries(scanEntries.filter(entry=>scanSelection.has(entry.scanKey)));await setModalOpen(dialog,false);}
    catch(error){notify('无法导入：'+error.message,5000);}
  };
}
async function initializeNative() {
  if(!window.corner){document.getElementById('toast').textContent='请通过桌面应用启动。';document.getElementById('toast').classList.add('show');return;}
  try {
    let pendingBackdropStatus=null;
    window.corner.onBackdropMode?.(status=>{
      if(!status || !['snapshot','native'].includes(status.effective))return;
      if(nativeReady)handleBackdropMode(status);
      else pendingBackdropStatus=status;
    });
    const initial=await window.corner.bootstrap();
    settings=sanitizeSettings(initial.settings);
    backdropSupport={native:initial.backdropSupport?.native===true,...(typeof initial.backdropSupport?.reason==='string'?{reason:initial.backdropSupport.reason}:{})};
    if(!backdropSupport.native && settings.backdropMode==='native')settings.backdropMode='snapshot';
    const initialBackdropStatus=pendingBackdropStatus || initial.backdropStatus;
    if(initialBackdropStatus)handleBackdropMode(initialBackdropStatus);
    const restored=initial.layout || {version:1,items:[],customApps:[],aliases:{}};
    restoreLayout(LauncherData.validateLayout(restored));
    loadLayout();applySettings();
    setupConvenience();setupMascots();setupGroupTitle();setupShortcutRepair();setupNativePicker();
    nativeReady=true;
    if(pendingBackdropStatus && pendingBackdropStatus!==initialBackdropStatus)handleBackdropMode(pendingBackdropStatus);
    pendingBackdropStatus=null;
    render();
    document.getElementById('versionInfo').textContent='角落启动器 '+(initial.version || '');
    window.corner.onBackdrop(receiveBackdrop);
    window.corner.onToggle(()=>setOpen(!openRequested));
    // Window resize and focus transitions can deliver a late blur.
    // There is no visible expanded surface to dismiss until expansion completes.
    window.corner.onDismiss(()=>{if(opened && openRequested)setOpen(false);});
    window.corner.onBeforeQuit(async()=>{
      await flushNativeSave();
      await window.corner.readyToQuit();
    });
    refreshNativeIcons();
    if(initial.firstRun) {
      await setOpen(true);
      if(opened && openRequested){openAppPicker();queueNativeSave();}
    }
    if(initial.hotkeyAvailable===false) {
      document.getElementById('topmostNote').textContent+=' Alt + K 已被其他应用占用，可点击左上角入口唤起。';
      if(opened)notify('Alt + K 被其他应用占用，左上角入口仍可使用。',6000);
    }
    if(settings.autoRepair && customApps.length)inspectShortcuts(true);
  } catch(error) {
    nativeReady=true;
    try {await window.corner.setExpanded(true);}catch{}
    notify('启动数据读取失败：'+error.message+'。请重新启动应用，原存档保持不变。',30000);
    trigger.disabled=true;
  }
}
initializeNative();
