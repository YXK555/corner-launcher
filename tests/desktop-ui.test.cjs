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

test('startup refresh replaces a persisted generic shortcut icon without changing layout',async()=>{
  const source=read('native.js');
  const start=source.includes('function nativeIconKey(')?source.indexOf('function nativeIconKey('):source.indexOf('async function refreshNativeIcons(');
  const logic=source.slice(start,source.indexOf('function pickerSource('));
  const iconLogic=read('convenience.js').slice(read('convenience.js').indexOf('function appIcon('),read('convenience.js').indexOf('function addEntries('));
  const current=state(),white='data:image/png;base64,d2hpdGU=',actual='data:image/png;base64,YWN0dWFs';
  current.customApps[0].icon=white;current.customApps[0].iconLocation='C:\\Apps\\WeChat.exe,0';
  const layoutBefore=JSON.stringify({items:current.items,aliases:current.aliases});
  const history=new data.History(current);
  let requests=0,renders=0,saves=0,finish;
  const cache=new Map();
  const context={LauncherData:data,customApps:current.customApps,appById:new Map(current.customApps.map(app=>[app.id,app])),nativeIconCache:cache,nativeIconsPending:new Set(),nativeIconsRefreshed:new Set(),opened:true,drag:null,layoutHistory:history,layoutState:()=>current,queueNativeSave(){saves++;},render(){renders++;},notify(){},icons:{file:'fallback'},window:{corner:{icons:entries=>{requests++;assert.equal(entries[0].icon,white);return new Promise(resolve=>{finish=resolve;});}}}};
  const api=vm.runInNewContext(logic+'\n'+iconLogic+'\n({refreshNativeIcons,appIcon});',context);
  const first=api.refreshNativeIcons();await api.refreshNativeIcons();
  assert.equal(requests,1,'stored icons must still be refreshed, with no duplicate concurrent request');
  finish([{id:'custom-one',icon:actual}]);await first;
  assert.equal(current.customApps[0].icon,actual);assert.equal(cache.get(current.customApps[0].target),actual);
  assert.ok(api.appIcon({id:'custom-one'}).includes(actual));
  assert.equal(JSON.stringify({items:current.items,aliases:current.aliases}),layoutBefore);
  assert.equal(history.past.length,0);assert.equal(saves,1);assert.equal(renders,1);
  current.customApps[0].icon=white;
  assert.ok(api.appIcon({id:'custom-one'}).includes(actual),'fresh cache takes precedence after restoring an older history snapshot');
  await api.refreshNativeIcons();assert.equal(requests,1,'completed icon refresh must not cause a render loop');
  assert.equal(data.validateLayout(current).customApps[0].iconLocation,'C:\\Apps\\WeChat.exe,0');
});

test('concurrent inspection enrichment does not discard the refreshed native icon',async()=>{
  const source=read('native.js'),repair=read('shortcut-repair.js');
  const logic=source.slice(source.indexOf('function nativeIconKey('),source.indexOf('function pickerSource('));
  const inspection=repair.slice(repair.indexOf('function rememberResolvedMetadata('),repair.indexOf('function repairDialogOpen('));
  const current=state(),app=current.customApps[0],actual='data:image/png;base64,YWN0dWFs';
  app.icon='data:image/png;base64,d2hpdGU=';delete app.resolvedTarget;delete app.iconLocation;
  const snapshot=structuredClone(app),history=new data.History(current),cache=new Map();
  let finish,requests=0,saves=0;
  const context={LauncherData:data,customApps:current.customApps,appById:new Map([[app.id,app]]),nativeIconCache:cache,nativeIconsPending:new Set(),nativeIconsRefreshed:new Set(),opened:true,drag:null,layoutHistory:history,layoutState:()=>current,persistLayout(){history.commit(current);},queueNativeSave(){saves++;},render(){},notify(){},window:{corner:{icons:()=>{requests++;return new Promise(resolve=>{finish=resolve;});}}}};
  const api=vm.runInNewContext(logic+'\n'+inspection+'\n({refreshNativeIcons,rememberResolvedMetadata});',context);
  const pending=api.refreshNativeIcons();
  api.rememberResolvedMetadata([snapshot],[{id:app.id,status:'ok',resolvedTarget:'C:\\Apps\\WeChat.exe',iconLocation:''}]);
  const past=history.past.slice(),recordedAlias=JSON.parse(history.current).aliases[app.id];
  current.aliases[app.id]='尚未提交的简称';
  finish([{id:app.id,icon:actual,resolvedTarget:'C:\\Apps\\WeChat.exe',iconLocation:''}]);await pending;
  assert.equal(app.icon,actual);assert.equal(cache.get(app.target),actual);assert.equal(saves,1);
  assert.equal(app.resolvedTarget,'C:\\Apps\\WeChat.exe');assert.equal(app.iconLocation,'');
  assert.deepEqual(history.past,past);assert.equal(JSON.parse(history.current).aliases[app.id],recordedAlias,'icon hydration must not consume unrelated pending edits');
  assert.equal(current.aliases[app.id],'尚未提交的简称');
  await api.refreshNativeIcons();assert.equal(requests,1,'enriched metadata and completed refresh use the same signature');
});

function backdropHarness(expand) {
  const native=read('native.js'),interactions=read('interactions.js');
  const helper=native.slice(native.indexOf('function applyBackdrop('),native.indexOf('function nativeIconKey('));
  const opening=interactions.slice(interactions.indexOf('async function setOpen('),interactions.indexOf('function updateGuide('));
  const events=[],image={src:'',style:{},onload:null,complete:false,naturalWidth:0,getAttribute(){return this.src || null;},removeAttribute(){this.src='';},animate(_frames,options){events.push(['image-fade',options.duration]);return {finished:Promise.resolve(),cancel(){}};}};
  const controls={backdropMode:{value:'snapshot'},nativeBackdropOption:{disabled:false},backdropModeNote:{textContent:''},blur:{disabled:false,value:18},blurModeNote:{textContent:'',hidden:true}};
  const classes=new Set();
  const context={nativeReady:true,openRequested:false,opened:false,motionVersion:0,drag:null,currentGroup:null,backdropGeneration:null,earlyBackdropFrames:new Map(),backdropMotion:null,backdropSupport:{native:true},backdropStatus:{requested:'snapshot',effective:'snapshot'},nativeFrostVisible:false,lastNativeFrostArea:null,settings:{speed:100,blur:18,backdropMode:'snapshot'},regionFrost:{style:{width:'720px',height:'480px'}},reduceMotion:{matches:false},hideContextMenu(){},resetSearch(){},setSettingsOpen(){},cancelSearch(){},notify(){},clearBackdrop(){image.src='';},applySettings(){},render(){},playEntrance(){events.push(['icons']);},updateGuide(){},animate(){return {finished:Promise.resolve(),cancel(){}};},animateFrost(){return {finished:Promise.resolve(),cancel(){}};},trigger:{setAttribute(){}},launcher:{classList:{remove(){},add(){}},getAnimations:()=>[]},toolbar:{},grid:{querySelectorAll:()=>[]},search:{focus(){}},settingsDialog:{},document:{getElementById:id=>id==='backdropImage'?image:controls[id],querySelectorAll:()=>[],documentElement:{classList:{toggle:(name,value)=>value?classes.add(name):classes.delete(name)}}},window:{corner:{setExpanded:value=>value?expand():Promise.resolve(null)}}};
  const api=vm.runInNewContext(helper+'\n'+opening+'\n({setOpen,receiveBackdrop,...(typeof handleBackdropMode===\'function\'?{handleBackdropMode,syncBackdropModeControls,sendNativeFrostArea}: {})});',context);
  return {api,context,image,events,controls,classes};
}

test('icons enter immediately after resize while a later backdrop fades independently',async()=>{
  const h=backdropHarness(async()=>({generation:7,image:null}));
  await h.api.setOpen(true);
  assert.deepEqual(h.events,[['icons']]);assert.equal(h.image.src,'');
  h.api.receiveBackdrop({generation:7,image:'data:image/png;base64,bGF0ZXI='});
  assert.equal(h.image.src,'data:image/png;base64,bGF0ZXI=');assert.equal(h.events.length,1);
  h.image.onload();assert.deepEqual(h.events,[['icons'],['image-fade',140]]);
});

test('early backdrop delivery waits for its generation and closed or stale frames are ignored',async()=>{
  let resolveResize,generation=8;
  const h=backdropHarness(()=>new Promise(resolve=>{resolveResize=()=>resolve({generation,image:null});}));
  const opening=h.api.setOpen(true);
  h.api.receiveBackdrop({generation:8,image:'data:image/png;base64,ZWFybHk='});
  assert.equal(h.image.src,'');assert.equal(h.events.length,0);
  resolveResize();await opening;
  assert.deepEqual(h.events,[['icons']]);assert.equal(h.image.src,'data:image/png;base64,ZWFybHk=');
  await h.api.setOpen(false);
  h.api.receiveBackdrop({generation:8,image:'data:image/png;base64,Y2xvc2Vk'});assert.equal(h.image.src,'');
  generation=9;const reopening=h.api.setOpen(true);
  h.api.receiveBackdrop({generation:8,image:'data:image/png;base64,b2xk'});
  resolveResize();await reopening;assert.equal(h.image.src,'');
  h.api.receiveBackdrop({generation:8,image:'data:image/png;base64,b2xk'});assert.equal(h.image.src,'');
  h.api.receiveBackdrop({generation:9,image:'data:image/png;base64,Y3VycmVudA=='});assert.equal(h.image.src,'data:image/png;base64,Y3VycmVudA==');
});

test('background effect settings preserve the existing default and reject invalid modes',()=>{
  const source=read('interactions.js');
  const defaults=source.match(/const defaultSettings = [^\n]+/)[0];
  const sanitize=source.slice(source.indexOf('function sanitizeSettings('),source.indexOf('function saveSettings('));
  const validate=vm.runInNewContext(defaults+'\n'+sanitize+'\nsanitizeSettings;');
  assert.equal(validate({blur:24}).backdropMode,'snapshot');
  assert.equal(validate({backdropMode:'native'}).backdropMode,'native');
  assert.equal(validate({backdropMode:'invalid'}).backdropMode,'snapshot');
});

test('native effect controls retain blur value and report unsupported or fallback status',()=>{
  const h=backdropHarness(async()=>({generation:10,image:null}));
  h.context.settings.backdropMode='native';h.context.backdropSupport={native:false,reason:'此系统不支持原生磨砂'};
  h.api.syncBackdropModeControls();assert.equal(h.controls.nativeBackdropOption.disabled,true);assert.match(h.controls.backdropModeNote.textContent,/不支持/);
  h.context.backdropSupport={native:true};
  h.api.handleBackdropMode({requested:'native',effective:'native'});
  assert.equal(h.controls.blur.disabled,true);assert.equal(h.controls.blur.value,18);assert.ok(h.classes.has('native-frost'));assert.match(h.controls.blurModeNote.textContent,/Windows/);
  h.api.handleBackdropMode({requested:'native',effective:'snapshot',reason:'系统透明效果不可用'});
  assert.equal(h.controls.backdropMode.value,'native');assert.equal(h.controls.blur.disabled,false);assert.equal(h.controls.blur.value,18);assert.ok(!h.classes.has('native-frost'));assert.match(h.controls.backdropModeNote.textContent,/已使用当前磨砂/);
});

test('native glass receives only the frost area and ignores snapshot mode updates',async()=>{
  const h=backdropHarness(async()=>({generation:11,image:null,mode:'native'})),areas=[];
  const interactions=read('interactions.js');
  vm.runInNewContext(interactions.slice(interactions.indexOf('function animateFrost('),interactions.indexOf('function nameOf(')),h.context);
  h.context.window.corner.setFrostArea=async area=>areas.push(area);
  h.api.sendNativeFrostArea(true,420);assert.equal(areas.length,0);
  await h.api.setOpen(true);
  h.api.sendNativeFrostArea(true,420);
  assert.ok(areas.some(area=>area.width===720 && area.height===480 && area.visible));
  await h.api.setOpen(false);
  assert.equal(areas.at(-1).visible,false);assert.equal(areas.at(-1).duration,240);
});

test('switching back to snapshot adopts its new generation and retains an early frame',async()=>{
  const h=backdropHarness(async()=>({generation:12,image:null,mode:'native'}));await h.api.setOpen(true);
  h.api.receiveBackdrop({generation:13,image:'data:image/png;base64,bmV3'});assert.equal(h.image.src,'');
  h.api.handleBackdropMode({requested:'snapshot',effective:'snapshot',generation:13});
  assert.equal(h.image.src,'data:image/png;base64,bmV3');
  h.api.receiveBackdrop({generation:12,image:'data:image/png;base64,b2xk'});assert.equal(h.image.src,'data:image/png;base64,bmV3');
});

test('backdrop mode subscription precedes bootstrap and preserves the latest initialization event',async()=>{
  const source=read('native.js'),logic=source.slice(source.indexOf('async function initializeNative('),source.lastIndexOf('initializeNative();'));
  const handled=[],order=[],errors=[];let listener,finishBootstrap;
  const first={requested:'native',effective:'native',generation:2},duringSetup={requested:'native',effective:'snapshot',generation:3,reason:'unavailable'};
  const context={nativeReady:false,settings:{},backdropSupport:{},customApps:[],opened:false,openRequested:false,sanitizeSettings:value=>value,LauncherData:{validateLayout:value=>value},restoreLayout(){},loadLayout(){},applySettings(){listener(duringSetup);},setupConvenience(){},setupMascots(){},setupGroupTitle(){},setupShortcutRepair(){},setupNativePicker(){},render(){},refreshNativeIcons(){},receiveBackdrop(){},handleBackdropMode:status=>handled.push(status),trigger:{},document:{getElementById:()=>({textContent:'',classList:{add(){}}})},notify:message=>errors.push(message),window:{corner:{onBackdropMode(callback){order.push('subscribe');listener=callback;},bootstrap(){order.push('bootstrap');return new Promise(resolve=>{finishBootstrap=resolve;});},onBackdrop(){},onToggle(){},onDismiss(){},onBeforeQuit(){},setExpanded:async()=>null}}};
  const initialize=vm.runInNewContext(logic+'\ninitializeNative;',context);
  const pending=initialize();assert.deepEqual(order,['subscribe','bootstrap']);
  listener({requested:'native',effective:'snapshot',generation:1});listener(first);
  assert.deepEqual(handled,[]);
  finishBootstrap({settings:{backdropMode:'native',autoRepair:false},backdropSupport:{native:true},backdropStatus:{requested:'snapshot',effective:'snapshot',generation:0},layout:{version:1,items:[],customApps:[],aliases:{}},firstRun:false});
  await pending;
  assert.deepEqual(errors,[]);assert.deepEqual(handled,[first,duringSetup]);assert.equal(context.nativeReady,true);
  const live={requested:'native',effective:'native',generation:4};listener(live);assert.equal(handled.at(-1),live);
});

test('settings panel follows the frost right edge with a gap and stays inside narrow viewports',()=>{
  const source=read('interactions.js');
  const logic=source.slice(source.indexOf('function settingsPanelBounds('),source.indexOf('function positionSettingsPanel('));
  const bounds=vm.runInNewContext(logic+'\nsettingsPanelBounds;');
  assert.deepEqual({...bounds(740,1440)},{left:752,top:48,width:310});
  assert.deepEqual({...bounds(900,1100)},{left:776,top:48,width:310});
  assert.deepEqual({...bounds(310,320)},{left:14,top:48,width:292});
});

test('frost size and viewport updates reposition the existing settings panel',()=>{
  const source=read('interactions.js');
  const logic=source.slice(source.indexOf('function frostBounds('),source.indexOf('function animateFrost('));
  let gridRight=600;
  const context={innerWidth:1440,innerHeight:900,toolbar:{getBoundingClientRect:()=>({right:340,bottom:40})},grid:{getBoundingClientRect:()=>({right:gridRight,bottom:480})},regionFrost:{offsetLeft:0,style:{}},settingsDialog:{style:{}}};
  const update=vm.runInNewContext(logic+'\nupdateFrostBounds;',context);
  update();assert.equal(context.settingsDialog.style.left,'644px');assert.equal(context.settingsDialog.style.width,'310px');
  gridRight=800;update();assert.equal(context.settingsDialog.style.left,'844px');
  context.innerWidth=1000;update();assert.equal(context.settingsDialog.style.left,'676px');assert.equal(context.settingsDialog.style.top,'48px');
});
