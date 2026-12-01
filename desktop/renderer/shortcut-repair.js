let repairReady=false;
let repairSelectedId=null;
let repairBusy=false;
let repairResults=new Map();
let repairPickedEntry=null;
function rememberResolvedMetadata(entries,results) {
  let changed=false;
  for(const result of results) {
    const current=appById.get(result.id),original=entries.find(app=>app.id===result.id);
    if(!current || current.target!==original?.target)continue;
    for(const [key,value] of Object.entries(LauncherData.metadata(result)))if(current[key]!==value){current[key]=value;changed=true;}
  }
  if(changed)persistLayout();
}
function repairDialogOpen(){return document.getElementById('repairDialog')?.open===true;}
function repairReport() {
  const entries=[];
  for(const item of items.flatMap(childrenOf)) {
    const app=appById.get(item.id);if(!app)continue;
    const result=repairResults.get(item.id);
    const current=result && result.target===app.target;
    const status=current?result.status:'unverified';
    entries.push({...app,group:ownerOf(item)?.name || '主界面',status,issue:status==='missing',label:status==='ok'?'目标可用':status==='missing'?'目标失效':'尚未核验',detail:current?result.reason || '':app.kind==='url'?'使用默认浏览器打开；不检查网络连通性。':'点击重新检查，验证目标是否存在。'});
  }
  return {entries,issues:entries.filter(entry=>entry.issue),unverified:entries.filter(entry=>entry.status==='unverified')};
}
function repairSummaryText(report) {
  if(repairBusy)return '正在检查快捷方式目标…';
  if(!report.entries.length)return '还没有需要检查的入口';
  if(report.issues.length)return `${report.issues.length} 个入口需要修复 · ${report.entries.length} 个入口已记录`;
  if(report.unverified.length)return `${report.unverified.length} 个入口尚未核验`;
  return `${report.entries.length} 个入口目标可用`;
}
function refreshRepairStatus() {
  if(!repairReady)return;
  const report=repairReport();
  document.getElementById('repairStatus').textContent=repairSummaryText(report);
  if(repairDialogOpen())renderRepairList(report);
}
function renderRepairList(report=repairReport()) {
  const list=document.getElementById('repairList');list.replaceChildren();
  document.getElementById('repairSummary').textContent=repairSummaryText(report);
  for(const entry of report.entries) {
    const row=document.createElement('button');row.type='button';row.className='repair-entry';row.dataset.id=entry.id;row.setAttribute('aria-pressed',String(repairSelectedId===entry.id));
    const name=document.createElement('span');name.className='repair-entry-name';name.textContent=entry.name;
    const status=document.createElement('span');status.className='repair-entry-state'+(entry.issue?' needs-attention':'');status.textContent=entry.label;
    const location=document.createElement('span');location.className='repair-entry-location';location.textContent=entry.group+' · '+entry.target;
    row.append(name,status,location);row.onclick=()=>selectRepairEntry(entry.id);list.append(row);
  }
  if(repairSelectedId && !report.entries.some(entry=>entry.id===repairSelectedId))repairSelectedId=null;
  document.getElementById('repairEditor').hidden=!repairSelectedId;
  for(const id of ['repairRefresh','repairAuto'])document.getElementById(id).disabled=repairBusy;
}
function selectRepairEntry(id) {
  const entry=repairReport().entries.find(app=>app.id===id);if(!entry)return;
  repairSelectedId=id;repairPickedEntry=null;renderRepairList();
  document.getElementById('repairName').value=entry.name;
  document.getElementById('repairKind').value=entry.kind;
  document.getElementById('repairTarget').value=entry.target;
  document.getElementById('repairEntryNote').textContent=entry.detail;
  document.getElementById('repairError').textContent='';
  document.getElementById('repairRemoveMissing').hidden=entry.status!=='missing';
}
async function inspectShortcuts(autoRepair=false) {
  if(repairBusy)return;
  repairBusy=true;refreshRepairStatus();
  try {
    const entries=structuredClone(customApps.filter(app=>items.flatMap(childrenOf).some(item=>item.id===app.id)));
    const result=await window.corner.inspect(entries);
    rememberResolvedMetadata(entries,result.results || []);
    repairResults=new Map((result.results || []).map(row=>[row.id,{...row,target:entries.find(app=>app.id===row.id)?.target}]));
    if(autoRepair && (result.results || []).some(row=>row.status==='missing'))await applyAutomaticRepairs(entries.filter(app=>repairResults.get(app.id)?.status==='missing'));
  } catch(error){notify('快捷方式检查失败：'+error.message,5000);}
  finally {repairBusy=false;refreshRepairStatus();}
}
async function applyAutomaticRepairs(entries) {
  const result=await window.corner.repair(entries);
  const state=structuredClone(layoutState());let count=0;
  for(const repair of result.repairs || []) {
    const app=state.customApps.find(entry=>entry.id===repair.id);
    const original=entries.find(entry=>entry.id===repair.id);
    if(!app || app.target!==original?.target || !LauncherData.localPath(repair.target))continue;
    app.target=repair.target;app.needsRelink=false;
    for(const key of ['icon','resolvedTarget','arguments','identity','shortcutName','workingDirectory','iconLocation'])delete app[key];
    Object.assign(app,LauncherData.metadata(repair));count++;
    repairResults.set(app.id,{id:app.id,target:app.target,status:'unverified',reason:'已匹配新目标，正在重新检查。'});
  }
  if(count) {
    restoreLayout(LauncherData.validateLayout(state));render();refreshNativeIcons();
    const verified=await window.corner.inspect(customApps);
    repairResults=new Map((verified.results || []).map(row=>[row.id,{...row,target:customApps.find(app=>app.id===row.id)?.target}]));
    notify(`已自动修复 ${count} 个入口，位置和分组已保留。`,4500);
  } else if(repairDialogOpen())notify('未找到唯一可信匹配，请选择新目标。',4500);
  if((result.unresolved || []).length && repairDialogOpen())document.getElementById('repairSummary').textContent=`${count?`已修复 ${count} 个；`:''}${result.unresolved.length} 个目标需要手动选择`;
}
async function openShortcutRepair(id=null) {
  hideContextMenu();setSettingsOpen(false);repairSelectedId=null;renderRepairList();
  await setModalOpen(document.getElementById('repairDialog'),true);
  if(id)selectRepairEntry(id);
  await inspectShortcuts(false);
  if(id)selectRepairEntry(id);
}
function setupShortcutRepair() {
  repairReady=true;
  const toggle=document.getElementById('repairAutoCheck');toggle.checked=settings.autoRepair;
  toggle.onchange=()=>{settings.autoRepair=toggle.checked;saveSettings();if(settings.autoRepair)inspectShortcuts(true);};
  const panel=document.getElementById('repairDialog');setupModalMotion(panel);
  document.getElementById('checkShortcuts').onclick=()=>openShortcutRepair();
  document.getElementById('repairClose').onclick=()=>setModalOpen(panel,false);
  document.getElementById('repairRefresh').onclick=()=>inspectShortcuts(false);
  document.getElementById('repairAuto').onclick=()=>inspectShortcuts(true);
  document.getElementById('repairBrowse').onclick=async()=>{
    try {
      const kind=document.getElementById('repairKind').value;
      if(kind==='url'){document.getElementById('repairTarget').focus();return;}
      const result=await window.corner.pick(kind);
      if(result?.entries?.length){repairPickedEntry=result.entries[0];document.getElementById('repairTarget').value=repairPickedEntry.target;document.getElementById('repairKind').value=repairPickedEntry.kind;document.getElementById('repairEntryNote').textContent='已选择新目标，点击保存绑定后生效。';}
    }catch(error){document.getElementById('repairError').textContent=error.message;}
  };
  document.getElementById('repairForm').onsubmit=async event=>{
    event.preventDefault();const button=document.getElementById('repairSave');button.disabled=true;
    try {
      const existing=appById.get(repairSelectedId);
      if(!existing)throw new Error('入口已移除，请重新选择');
      const previousTarget=existing.target,app=structuredClone(existing);
      const kind=document.getElementById('repairKind').value;
      const input=document.getElementById('repairTarget').value.trim();
      const target=kind==='url'?LauncherData.webURL(input):LauncherData.localPath(input);
      if(!target)throw new Error('请填写完整文件路径，或使用选择新目标');
      app.name=document.getElementById('repairName').value.trim();app.kind=kind;app.target=target;app.needsRelink=false;
      for(const key of ['icon','resolvedTarget','arguments','identity','shortcutName','workingDirectory','iconLocation'])delete app[key];
      if(repairPickedEntry?.target===target && repairPickedEntry.kind===kind)Object.assign(app,LauncherData.metadata(repairPickedEntry));
      const verification=await window.corner.inspect([app]);
      const result=verification.results?.find(row=>row.id===app.id);
      if(result?.status==='missing')throw new Error(result.reason || '所选目标不存在，请重新选择');
      Object.assign(app,LauncherData.metadata(result || {}));
      if(appById.get(app.id)?.target!==previousTarget)throw new Error('这个入口已经改变，请重新选择后再保存');
      const state=structuredClone(layoutState()),index=state.customApps.findIndex(entry=>entry.id===app.id);
      state.customApps[index]=app;
      const checked=LauncherData.validateLayout(state);
      restoreLayout(checked);repairResults.set(app.id,{...result,target});render();refreshNativeIcons();selectRepairEntry(app.id);
      document.getElementById('repairEntryNote').textContent='已保存新目标，位置、分组和简称已保留。';
    }catch(error){document.getElementById('repairError').textContent=error.message;}
    finally{button.disabled=false;}
  };
  document.getElementById('repairRemoveMissing').onclick=()=>{
    const id=repairSelectedId;if(!id)return;
    items=items.filter(item=>item.id!==id);
    for(const item of items)if(item.type==='group')item.children=item.children.filter(child=>child.id!==id);
    customApps=customApps.filter(app=>app.id!==id);appById.delete(id);delete aliases[id];repairSelectedId=null;
    render();renderRepairList();
  };
  refreshRepairStatus();
}
