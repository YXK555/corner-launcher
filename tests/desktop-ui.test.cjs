const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const root=path.resolve(__dirname,'../desktop/renderer');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const pinyinPro=require(path.join(root,'assets/pinyin-pro-3.18.2.js'));
const dataSource=read('data.js').split('const svg=')[0];
const data=vm.runInNewContext(dataSource+'\nLauncherData;',{URL,pinyinPro});
const state=()=>({version:1,items:[{id:'custom-one',type:'app'}],customApps:[{id:'custom-one',name:'微信',kind:'file',target:'C:\\Apps\\WeChat.lnk',resolvedTarget:'C:\\Apps\\WeChat.exe',arguments:'--profile work',workingDirectory:'C:\\Apps'}],aliases:{'custom-one':'沟通'}});

test('renderer scripts share one valid classic-script scope and package no demo surfaces',()=>{
  const html=read('index.html');
  const scripts=[...html.matchAll(/<script src="([^"]+)"/g)].map(match=>match[1]);
  assert.equal(scripts.length,8);
  new vm.Script(scripts.map(read).join('\n'));
  assert.match(html,/script-src 'self'/);
  assert.doesNotMatch(html,/<script(?:\s[^>]*)?>\s*[^\s<]/);
  assert.doesNotMatch(html,/\son\w+\s*=/i);
  assert.doesNotMatch(html,/preview-controls|scene-web|scene-chat|交互草图|示例应用|\/files\//);
  assert.match(html,/class="launcher closed" inert/);
  for(const script of scripts.filter(name=>!name.startsWith('assets/')))assert.doesNotMatch(read(script),/prototype\.(layout|settings)|localStorage|window\.open\(/);
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]);
  assert.equal(ids.length,new Set(ids).size);
  for(const script of scripts.filter(name=>!name.startsWith('assets/'))) {
    for(const [,id] of read(script).matchAll(/getElementById\(['"]([^'"]+)['"]\)/g))assert.ok(ids.includes(id),`${script} references missing #${id}`);
  }
});

test('fresh install has no seeded apps and scanned import preserves launch metadata',()=>{
  assert.match(read('data.js'),/const apps=\[\]/);
  assert.match(read('interactions.js'),/let items = \[\]/);
  const checked=data.validateLayout(state());
  assert.equal(checked.customApps[0].resolvedTarget,'C:\\Apps\\WeChat.exe');
  assert.equal(checked.customApps[0].arguments,'--profile work');
  assert.equal(checked.customApps[0].workingDirectory,'C:\\Apps');
});

test('search accepts Chinese, full pinyin, initials and aliases',()=>{
  for(const query of ['微信','weixin','wx','沟通'])assert.equal(data.matches('微信','沟通',query),true);
  assert.equal(data.matches('微信','沟通','不存在'),false);
});

test('layout import rejects executable URLs, relative paths, duplicates and nested groups',()=>{
  const badURL=state();badURL.customApps[0].kind='url';badURL.customApps[0].target='javascript:alert(1)';assert.throws(()=>data.validateLayout(badURL));
  const badPath=state();badPath.customApps[0].target='WeChat.exe';assert.throws(()=>data.validateLayout(badPath));
  const duplicate=state();duplicate.items.push(duplicate.items[0]);assert.throws(()=>data.validateLayout(duplicate));
  const nested=state();nested.items=[{id:'group-one',type:'group',name:'父组',children:[{id:'group-two',type:'group',name:'子组',children:nested.items}]}];assert.throws(()=>data.validateLayout(nested));
  assert.equal(data.safeIcon('data:image/svg+xml,<svg onload=alert(1)>'),undefined);
  assert.equal(data.safeIcon('data:image/png;base64,aGVsbG8='),'data:image/png;base64,aGVsbG8=');
});

test('undo and redo restore complete layouts including repair targets',()=>{
  const original=state(),history=new data.History(original);
  const repaired=structuredClone(original);repaired.customApps[0].target='D:\\Apps\\WeChat.lnk';
  history.commit(repaired);
  assert.equal(history.undo().customApps[0].target,original.customApps[0].target);
  assert.equal(history.redo().customApps[0].target,repaired.customApps[0].target);
});

test('drag swaps two positions and merges without disturbing unrelated entries',()=>{
  const source=read('interactions.js');
  const logic=source.slice(source.indexOf('function classifyDrop('),source.indexOf('function iconOf('));
  const model=vm.runInNewContext(`function childrenOf(item){return item.type==='group'?item.children:[item];}\n${logic}\n({applyDrop,classifyDrop});`,{crypto});
  const a={id:'custom-a',type:'app'},b={id:'custom-b',type:'app'},c={id:'custom-c',type:'app'};
  const list=[a,b,c];model.applyDrop(list,a,c,'swap');assert.deepEqual(list,[c,b,a]);
  const group=model.applyDrop(list,a,b,'merge');assert.equal(list.length,2);assert.equal(list[0],c);assert.deepEqual([...group.children],[b,a]);
  assert.equal(model.classifyDrop(0,0,true,54,.58),'merge');
  assert.equal(model.classifyDrop(36,0,true,54,.58),'swap');
  assert.equal(model.classifyDrop(200,0,true,54,.58),null);
});

test('single remaining member replaces its group at the original position',()=>{
  const source=read('interactions.js');
  const logic=source.slice(source.indexOf('function normalizeGroups()'),source.indexOf('async function finishDrag('));
  const a={id:'custom-a',type:'app'},b={id:'custom-b',type:'app'},c={id:'custom-c',type:'app'},group={id:'group-one',type:'group',name:'组',children:[b]};
  const context={items:[a,group,c],currentGroup:group,resetSearch(){}};
  vm.runInNewContext(logic+'\nnormalizeGroups();',context);
  assert.deepEqual([...context.items],[a,b,c]);assert.equal(context.currentGroup,null);
  assert.doesNotMatch(source,/group-count|badge\.textContent = item\.children\.length/);
});

test('adding selected entries is additive, deduplicated and revives removed entries',()=>{
  const source=read('convenience.js');
  const logic=source.slice(source.indexOf('function addEntries('),source.indexOf('function addDroppedFiles('));
  let current=state();
  const context={LauncherData:data,crypto,structuredClone,apps:[],currentGroup:null,layoutState:()=>current,restoreLayout:next=>{current=next;},childrenOf:item=>item.type==='group'?item.children:[item],resetSearch(){},render(){},playEntrance(){},refreshNativeIcons(){},notify(){}};
  const add=vm.runInNewContext(logic+'\naddEntries;',context);
  assert.equal(add([{name:'微信',kind:'file',target:'c:/apps/wechat.lnk'},{name:'文档',kind:'folder',target:'D:\\Docs'}]),1);
  assert.equal(current.items.length,2);assert.equal(current.items[0].id,'custom-one');
  current.items=current.items.filter(item=>item.id!=='custom-one');
  assert.equal(add([{name:'微信',kind:'file',target:'C:\\Apps\\WeChat.lnk'}]),1);
  assert.equal(current.customApps.length,2);assert.equal(current.items.at(-1).id,'custom-one');
});

test('native launch waits for success before closing and leaves UI open on failure',async()=>{
  const source=read('interactions.js');
  const logic=source.slice(source.indexOf('async function activateItem('),source.indexOf('function removeItem('));
  let closeCalls=0,inspectionCalls=0,fail=false;
  const context={appById:new Map([['custom-one',state().customApps[0]]]),window:{corner:{launch:async()=>{if(fail)throw Error('目标不存在');}}},setOpen:async()=>{closeCalls++;},notify(){},inspectShortcuts:async()=>{inspectionCalls++;}};
  const launch=vm.runInNewContext(logic+'\nactivateItem;',context);
  await launch({id:'custom-one',type:'app'});assert.equal(closeCalls,1);
  fail=true;await launch({id:'custom-one',type:'app'});assert.equal(closeCalls,1);assert.equal(inspectionCalls,1);
});

test('inspection persists shortcut identity only for the target that was checked',()=>{
  const source=read('shortcut-repair.js');
  const logic=source.slice(source.indexOf('function rememberResolvedMetadata('),source.indexOf('function repairDialogOpen('));
  const entry=state().customApps[0];delete entry.resolvedTarget;delete entry.arguments;
  let saves=0;
  const merge=vm.runInNewContext(logic+'\nrememberResolvedMetadata;',{appById:new Map([[entry.id,entry]]),LauncherData:data,persistLayout(){saves++;}});
  const snapshot=structuredClone(entry);
  merge([snapshot],[{id:entry.id,status:'ok',resolvedTarget:'C:\\Apps\\WeChat.exe',arguments:'--new'}]);
  assert.equal(entry.arguments,'--new');assert.equal(entry.resolvedTarget,'C:\\Apps\\WeChat.exe');assert.equal(saves,1);
  entry.target='D:\\Apps\\New.lnk';
  merge([snapshot],[{id:entry.id,status:'ok',resolvedTarget:'C:\\Wrong\\Old.exe'}]);
  assert.equal(entry.resolvedTarget,'C:\\Apps\\WeChat.exe');assert.equal(saves,1);
});

test('removing a root entry frees its retained metadata',()=>{
  const source=read('interactions.js');
  const logic=source.slice(source.indexOf('function removeItem('),source.indexOf('function dissolveGroup('));
  const initial=state(),entry=initial.items[0];
  const context={items:initial.items,customApps:initial.customApps,aliases:initial.aliases,currentGroup:null,appById:new Map([[entry.id,initial.customApps[0]]]),ownerOf:()=>null,childrenOf:item=>item.type==='group'?item.children:[item],capturePositions:()=>new Map(),normalizeGroups(){},render(){},playEntrance(){}};
  const remove=vm.runInNewContext(logic+'\nremoveItem;',context);remove(entry);
  assert.equal(context.items.length,0);assert.equal(context.customApps.length,0);assert.equal(context.appById.size,0);assert.equal(Object.keys(context.aliases).length,0);
});

test('native expansion precedes entrance and collapse waits for motion completion',()=>{
  const source=read('interactions.js');
  const logic=source.slice(source.indexOf('async function setOpen('),source.indexOf('function updateGuide('));
  assert.ok(logic.indexOf('await window.corner.setExpanded(true)')<logic.indexOf('playEntrance()'));
  assert.ok(logic.indexOf('await Promise.allSettled(')<logic.indexOf('await window.corner.setExpanded(false)'));
  assert.match(logic,/version!==motionVersion/);
  assert.match(read('appearance.js'),/trigger\.hidden=false/);
});

test('quit flushes the most recent pending layout before acknowledging',async()=>{
  const source=read('native.js');
  const logic=source.slice(0,source.indexOf('function applyBackdrop('));
  const saves=[],latest=state();let timerCallback;
  const context={Promise,Map,Set,structuredClone,settings:{alwaysOnTop:true},layoutState:()=>latest,setTimeout:callback=>{timerCallback=callback;return 1;},clearTimeout(){},notify(){},window:{corner:{save:async value=>{saves.push(value);},setPreferences:async()=>{}}}};
  const api=vm.runInNewContext(logic+'\nnativeReady=true;({queueNativeSave,flushNativeSave});',context);
  api.queueNativeSave();assert.equal(saves.length,0);
  latest.customApps[0].name='修改后立即退出';
  await api.flushNativeSave();assert.equal(saves.length,1);assert.equal(saves[0].layout.customApps[0].name,'修改后立即退出');assert.ok(timerCallback);
  const quit=source.slice(source.indexOf('window.corner.onBeforeQuit('),source.indexOf('refreshNativeIcons();',source.indexOf('window.corner.onBeforeQuit(')));
  assert.ok(quit.indexOf('await flushNativeSave()')<quit.indexOf('await window.corner.readyToQuit()'));
});
