function syncHistoryControls() {
  const undo=document.getElementById('undoLayout'),redo=document.getElementById('redoLayout');
  if(undo)undo.disabled=!layoutHistory?.past.length;
  if(redo)redo.disabled=!layoutHistory?.future.length;
}
function changeHistory(direction) {
  if(drag)finishDrag(true);
  const state=layoutHistory[direction]();
  if(!state){notify(direction==='undo'?'没有可撤销的操作':'没有可重做的操作');return;}
  restoreLayout(state);writeLayout();render();playEntrance();
  notify(direction==='undo'?'已撤销上一步':'已重做');
}
function ownerOf(item) { return items.find(entry=>entry.type==='group' && entry.children.includes(item)) || null; }
function searchItems(query) {
  if(!query)return currentItems();
  const candidates=currentGroup ? currentGroup.children : items.flatMap(item=>item.type==='group'?[item,...item.children]:[item]);
  return candidates.filter(item=>LauncherData.matches(nameOf(item),aliases[item.id] || '',query));
}
function refreshSearch() { clearTimeout(searchTimer);render();playEntrance(); }
function resetSearch() { clearTimeout(searchTimer);search.value=''; }
function cancelSearch() { clearTimeout(searchTimer); }
function appIcon(item) {
  const app=appById.get(item.id);
  const icon=LauncherData.safeIcon(app?.icon) || LauncherData.safeIcon(nativeIconCache.get(app?.target));
  return icon ? `<img class="app-icon" src="${icon}" alt="" draggable="false">` : icons[app?.kind] || icons.file;
}
function addEntries(entries) {
  if(!entries.length)return 0;
  const state=structuredClone(layoutState());
  const existing=new Map(state.customApps.map(app=>[LauncherData.targetKey(app),app]));
  const present=new Set(state.items.flatMap(childrenOf).map(item=>item.id));
  let count=0;
  for(const entry of entries) {
    const key=LauncherData.targetKey(entry);
    let app=existing.get(key);
    if(app && present.has(app.id))continue;
    if(!app) {
      app={id:'custom-'+crypto.randomUUID(),name:entry.name,kind:entry.kind,target:entry.target,needsRelink:false,...LauncherData.metadata(entry)};
      state.customApps.push(app);existing.set(key,app);
    }
    present.add(app.id);state.items.push({id:app.id,type:'app'});count++;
    if(entry.alias)state.aliases[app.id]=entry.alias;
  }
  const checked=LauncherData.validateLayout(state,apps);
  restoreLayout(checked);resetSearch();render();playEntrance();refreshNativeIcons();
  notify(count?`已添加 ${count} 项到主界面${currentGroup?'，点击空白处查看':''}`:'所选项目已在启动器中');
  return count;
}
function addDroppedFiles(files,folder=false) {
  return addEntries([...files].map(file=>{
    const target=window.corner.getFilePath(file);
    if(!target)throw new Error('无法取得文件路径，请使用“选择文件”添加');
    return {name:file.name,kind:folder?'folder':'file',target};
  }));
}
function editingText(target) { return !!target.closest?.('input,textarea,[contenteditable="true"]'); }
function setupConvenience() {
  const addDialog=document.getElementById('addDialog');
  const addForm=document.getElementById('addForm');
  const addKind=document.getElementById('addKind');
  const addTarget=document.getElementById('addTarget');
  setupModalMotion(addDialog);setupModalMotion(dialog);setupModalMotion(shortcutDetails);
  document.getElementById('add').onclick=()=>{hideContextMenu();setSettingsOpen(false);document.getElementById('addError').textContent='';playAddButton();setModalOpen(addDialog,true);};
  document.getElementById('addClose').onclick=()=>setModalOpen(addDialog,false);
  document.getElementById('chooseExisting').onclick=async()=>{if(await setModalOpen(addDialog,false))openAppPicker();};
  addKind.onchange=()=>{
    addTarget.placeholder=addKind.value==='url'?'https://example.com':addKind.value==='folder'?'C:\\工作资料':'C:\\工作资料\\项目.pdf';
    document.getElementById('targetNote').textContent=addKind.value==='url'?'网址会使用默认浏览器打开。':'请填写文件或文件夹的完整路径，也可使用上方选择按钮。';
  };
  addForm.onsubmit=async event=>{
    event.preventDefault();
    try {
      const kind=addKind.value;
      const target=kind==='url'?LauncherData.webURL(addTarget.value.trim()):addTarget.value.trim();
      addEntries([{name:document.getElementById('addName').value.trim(),kind,target,alias:document.getElementById('addAlias').value.trim()}]);
      await setModalOpen(addDialog,false);addForm.reset();addKind.onchange();
    }catch(error){document.getElementById('addError').textContent=error.message;}
  };
  for(const [button,kind] of [['pickFile','file'],['pickFolder','folder']]) {
    document.getElementById(button).onclick=async()=>{
      const control=document.getElementById(button);control.disabled=true;
      try {const result=await window.corner.pick(kind);if(result?.entries?.length){addEntries(result.entries);await setModalOpen(addDialog,false);}}
      catch(error){notify('添加失败：'+error.message,5000);}
      finally{control.disabled=false;}
    };
  }
  document.getElementById('saveAlias').onclick=async()=>{
    if(!detailItem)return;
    aliases[detailItem.id]=document.getElementById('detailAlias').value.trim();
    persistLayout();await setModalOpen(shortcutDetails,false);refreshSearch();notify('搜索简称已保存');
  };
  search.oninput=()=>{if(!composingSearch){clearTimeout(searchTimer);searchTimer=setTimeout(refreshSearch,90);}};
  search.addEventListener('compositionstart',()=>{composingSearch=true;clearTimeout(searchTimer);});
  search.addEventListener('compositionend',()=>{composingSearch=false;refreshSearch();});
  search.addEventListener('keydown',event=>{
    if(event.isComposing || composingSearch || event.keyCode===229)return;
    if(event.key==='Enter') {
      event.preventDefault();
      const first=searchItems(search.value.trim())[0];
      if(first)activateItem(first);
    }
    if(event.key==='ArrowDown'){event.preventDefault();grid.querySelector('.app')?.focus();}
  });
  clearSearch.onclick=()=>{resetSearch();refreshSearch();search.focus();};
  document.addEventListener('keydown',event=>{
    if(event.isComposing || event.repeat || dialog.open || shortcutDetails.open || addDialog.open || repairDialogOpen())return;
    if(event.altKey && event.code==='KeyK') {
      event.preventDefault();
      if(!opened)setOpen(true);
      else {setSettingsOpen(false);search.focus();search.select();}
    }
    if((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='z' && !editingText(event.target)) {
      event.preventDefault();changeHistory(event.shiftKey?'redo':'undo');
    }
  });
  grid.addEventListener('keydown',event=>{
    if(event.altKey || event.isComposing || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
    const cells=[...grid.querySelectorAll('.app')],index=cells.indexOf(document.activeElement);
    if(index<0)return;
    event.preventDefault();
    const columns=Number(getComputedStyle(grid).getPropertyValue('--columns')) || 1;
    const offset={ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns,ArrowDown:columns}[event.key];
    cells[Math.max(0,Math.min(cells.length-1,index+offset))]?.focus();
  });
  document.getElementById('undoLayout').onclick=()=>changeHistory('undo');
  document.getElementById('redoLayout').onclick=()=>changeHistory('redo');
  document.getElementById('exportLayout').onclick=async()=>{
    try {const result=await window.corner.exportLayout({settings,layout:layoutState()});if(result!==null && result?.canceled!==true)notify('布局备份已导出');}
    catch(error){notify('导出失败：'+error.message,5000);}
  };
  document.getElementById('importLayout').onclick=async()=>{
    try {
      const result=await window.corner.importLayout();if(!result)return;
      const validated=LauncherData.validateLayout(result.layout || result,apps);
      restoreLayout(validated);resetSearch();render();playEntrance();refreshNativeIcons();
      notify('布局已导入，可撤销恢复原布局');
      if(settings.autoRepair)inspectShortcuts(true);
    }catch(error){notify('导入失败，当前布局未改动：'+error.message,5000);}
  };
  // File and URL drops only store shortcut metadata. No file content is uploaded.
  const hasExternalDrop=event=>[...event.dataTransfer.types].some(type=>['Files','text/uri-list','text/plain'].includes(type));
  document.addEventListener('dragover',event=>{
    if(!opened || !hasExternalDrop(event) || event.target.closest?.('dialog,input,textarea'))return;
    event.preventDefault();event.dataTransfer.dropEffect='copy';
    launcher.classList.add('external-drop');
  });
  document.addEventListener('dragleave',event=>{if(!event.relatedTarget)launcher.classList.remove('external-drop');});
  document.addEventListener('drop',event=>{
    launcher.classList.remove('external-drop');
    if(!opened || !hasExternalDrop(event))return;
    event.preventDefault();
    if(event.target.closest?.('dialog,input,textarea'))return;
    try {
      const files=[...event.dataTransfer.items].filter(item=>item.kind==='file');
      if(files.length) {
        addEntries(files.map(item=>{
          const entry=item.webkitGetAsEntry?.(),file=item.getAsFile();
          const name=entry?.name || file?.name;
          if(!name)throw new Error('无法识别拖入的文件');
          const target=file && window.corner.getFilePath(file);
          if(!target)throw new Error('无法读取拖入项目的路径，请使用选择文件或文件夹');
          return {name,kind:entry?.isDirectory?'folder':'file',target};
        }));
      } else {
        const text=(event.dataTransfer.getData('text/uri-list') || event.dataTransfer.getData('text/plain')).trim();
        const targets=text.split(/\r?\n/).filter(line=>line.trim() && !line.startsWith('#'));
        addEntries(targets.map(value=>{const target=LauncherData.webURL(value.trim());return {name:new URL(target).hostname,kind:'url',target};}));
      }
    }catch(error){notify(error.message,4500);}
  });
  syncHistoryControls();
}
