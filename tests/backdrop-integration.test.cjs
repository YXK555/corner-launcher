const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const state=require('../desktop/state.cjs');
const windowState=require('../desktop/window-state.cjs');
const source=fs.readFileSync(path.join(__dirname,'../desktop/main.cjs'),'utf8');
const plain=value=>JSON.parse(JSON.stringify(value));

// Execute the real main module and real capture-generation controller. Only OS
// surfaces and persistence are replaced; IPC calls still cross its trusted gate.
async function fixture({supported=true,prepare=true,prepareWait=null,settings={}}={}) {
  const handlers=new Map(),messages=[],captures=[],waiting=[],requests=[],frostCalls=[];
  const display={id:2,bounds:{x:-1600,y:0,width:1600,height:900},size:{width:1600,height:900},workArea:{x:-1600,y:24,width:1600,height:836},scaleFactor:1};
  let startup,win,onNativeFailure,stored={settings,layout:{version:1,items:[],customApps:[],aliases:{}},firstRun:true};
  class Window extends EventEmitter {
    constructor(options){super();win=this;this.bounds={x:options.x,y:options.y,width:options.width,height:options.height};this.visible=false;this.protection=[];this.webContents=new EventEmitter();Object.assign(this.webContents,{mainFrame:{url:'corner://app/index.html'},send:(channel,value)=>messages.push({channel,value}),setWindowOpenHandler(){}});}
    isDestroyed(){return false;}
    getBounds(){return this.bounds;}
    setBounds(value){this.bounds={...value};}
    setAlwaysOnTop(){}
    setContentProtection(value){this.protection.push(value);}
    show(){this.visible=true;}
    showInactive(){this.visible=true;}
    focus(){this.focused=true;}
    isFocused(){return this.focused;}
    moveBottom(){}
    setMenu(){}
    reload(){}
    async loadURL(url){this.loadedURL=url;this.webContents.mainFrame.url=url;}
  }
  const frost={supported,failed:false,shown:false,area:null,
    async prepare(){frostCalls.push(['prepare']);if(prepareWait)await prepareWait;if(!prepare){this.failed=true;onNativeFailure(Error('prepare failed'));}return prepare;},
    setArea(area){this.area={...area};frostCalls.push(['area',this.area]);return true;},
    show(options){this.shown=true;frostCalls.push(['show',{...options}]);return Promise.resolve(true);},
    hide(options){this.shown=false;frostCalls.push(['hide',{...options}]);return Promise.resolve(true);},
    destroy(){this.shown=false;}
  };
  class Store {
    constructor(){this.pending=Promise.resolve();}
    async load(){return structuredClone(stored);}
    async save(value){stored={...state.validateState(value),firstRun:false};}
  }
  const app=new EventEmitter();
  Object.assign(app,{isPackaged:true,commandLine:{hasSwitch:()=>false},setName(){},setAppUserModelId(){},requestSingleInstanceLock:()=>true,getPath:()=>'/mock/user-data',getVersion:()=>'test',setLoginItemSettings(){},quit(){},whenReady(){return {then(callback){startup=Promise.resolve().then(callback);return startup;}};}});
  class Tray extends EventEmitter {setToolTip(){} setContextMenu(){}}
  const image={isEmpty:()=>false,resize(){return this;}};
  const electron={app,BrowserWindow:Window,ipcMain:{handle:(name,callback)=>handlers.set(name,callback)},protocol:{registerSchemesAsPrivileged(){},handle(){}},net:{},screen:Object.assign(new EventEmitter(),{getPrimaryDisplay:()=>display,getDisplayMatching:()=>display,getDisplayNearestPoint:()=>display,getCursorScreenPoint:()=>({x:-1000,y:100})}),globalShortcut:{register:()=>true,unregisterAll(){}},Tray,Menu:{buildFromTemplate:value=>value},nativeImage:{createFromPath:()=>image},shell:{},dialog:{showErrorBox(){}},nativeTheme:{shouldUseDarkColors:true},session:{defaultSession:{setPermissionRequestHandler(){},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}}},desktopCapturer:{getSources(){return new Promise(resolve=>{captures.push({resolve});for(const notify of waiting.splice(0))notify();});}}};
  const dependencies={electron,'./state.cjs':{...state,StateStore:Store},'./services/shortcuts.cjs':{createShortcutService:()=>({})},'./native-frost.cjs':{createNativeFrost(options){onNativeFailure=options.onFailure;return frost;}},'./window-state.cjs':{...windowState,createBackdropLoader(...args){const loader=windowState.createBackdropLoader(...args);return {cancel:()=>loader.cancel(),load(display){const request=loader.load(display);requests.push(request);return request;}};}}};
  vm.runInNewContext(source,{require:name=>Object.hasOwn(dependencies,name)?dependencies[name]:require(name),__dirname:path.join(__dirname,'../desktop'),process:{execPath:'C:\\Mock\\Corner.exe'},Buffer,Promise,setTimeout,clearTimeout,Response,console},{filename:'desktop/main.cjs'});
  await startup;
  const invoke=(name,...args)=>handlers.get('corner:'+name)({sender:win.webContents,senderFrame:win.webContents.mainFrame},...args);
  const waitForCapture=async index=>{while(!captures[index])await new Promise(resolve=>waiting.push(resolve));};
  const finishCapture=(index,label='screen')=>captures[index].resolve([{display_id:String(display.id),thumbnail:{isEmpty:()=>false,getSize:()=>({width:1600,height:900}),crop:()=>({toJPEG:()=>Buffer.from(label)})}}]);
  return {invoke,win,display,screen:electron.screen,frost,frostCalls,messages,captures,requests,waitForCapture,finishCapture,
    failNative(){frost.failed=true;frost.shown=false;onNativeFailure(Error('native window stopped'));},
    async dispose(){await invoke('expanded',false);for(const capture of captures)capture.resolve([]);await Promise.allSettled(requests.map(request=>request.done));}
  };
}

test('main bootstrap defaults to snapshot and expansion completes before capture',{timeout:3000},async t=>{
  const h=await fixture();t.after(()=>h.dispose());
  const initial=await h.invoke('bootstrap');
  assert.equal(initial.backdropSupport.native,true);assert.equal(initial.backdropStatus.effective,'snapshot');assert.equal(initial.firstRun,true);
  const opened=await h.invoke('expanded',true);
  assert.equal(opened.mode,'snapshot');assert.equal(opened.image,null);assert.ok(Number.isInteger(opened.generation));
  assert.deepEqual(h.win.bounds,h.display.workArea);assert.equal(h.win.visible,true);
  await h.waitForCapture(0);assert.equal(h.messages.filter(event=>event.channel==='corner:backdrop').length,0);
  h.finishCapture(0);await h.requests[0].done;
  const delivered=h.messages.find(event=>event.channel==='corner:backdrop').value;
  assert.equal(delivered.generation,opened.generation);assert.match(delivered.image,/^data:image\/jpeg;base64,/);
  assert.equal((await h.invoke('backdrop')).image,delivered.image);assert.deepEqual(h.win.protection,[true,false]);
});

test('switching to native cancels stale captures and clamps only the requested frost area',{timeout:3000},async t=>{
  const h=await fixture();t.after(()=>h.dispose());
  const opened=await h.invoke('expanded',true);await h.waitForCapture(0);
  const applied=await h.invoke('preferences',{backdropMode:'native'});
  assert.equal(applied.backdropStatus.effective,'native');assert.ok(applied.backdropStatus.generation>opened.generation);
  h.finishCapture(0,'stale');await h.requests[0].done;
  assert.equal(h.messages.filter(event=>event.channel==='corner:backdrop').length,0);assert.equal(h.requests.length,1);
  await h.invoke('frost-area',{width:700.2,height:350.1,visible:true,duration:140});
  assert.deepEqual(h.frost.area,{x:-1600,y:24,width:701,height:351,scaleFactor:1});assert.equal(h.frost.shown,true);
  await h.invoke('frost-area',{width:99999,height:99999,visible:true,duration:9999});
  assert.deepEqual(h.frost.area,{...h.display.workArea,scaleFactor:1});
  await assert.rejects(h.invoke('frost-area',{width:NaN,height:100,visible:true}),/磨砂区域无效/);
  await h.invoke('expanded',false);assert.equal(h.frost.shown,false);assert.deepEqual(h.frostCalls.at(-1),['hide',{duration:0}]);
  await h.invoke('frost-area',{width:500,height:300,visible:true});assert.equal(h.frost.shown,false);
  assert.deepEqual(h.win.bounds,{x:-1600,y:0,width:64,height:64});
});

test('switching back to snapshot starts a new generation and hides native glass',{timeout:3000},async t=>{
  const h=await fixture({settings:{backdropMode:'native'}});t.after(()=>h.dispose());
  assert.equal((await h.invoke('bootstrap')).backdropStatus.effective,'native');
  const native=await h.invoke('expanded',true);assert.equal(h.captures.length,0);
  await h.invoke('frost-area',{width:640,height:420,visible:true});assert.equal(h.frost.shown,true);
  const applied=await h.invoke('preferences',{backdropMode:'snapshot'});
  assert.equal(applied.backdropStatus.effective,'snapshot');assert.ok(applied.backdropStatus.generation>native.generation);assert.equal(h.frost.shown,false);
  await h.waitForCapture(0);h.finishCapture(0,'fresh');await h.requests[0].done;
  const frame=h.messages.find(event=>event.channel==='corner:backdrop').value;
  assert.equal(frame.generation,applied.backdropStatus.generation);
  assert.equal(await h.invoke('frost-area',{width:500,height:300,visible:true}),false);
});

test('prepare failure reports fallback and collapse leaves no glass or late snapshot',{timeout:3000},async t=>{
  const h=await fixture({prepare:false});t.after(()=>h.dispose());
  await h.invoke('expanded',true);await h.waitForCapture(0);
  const applied=await h.invoke('preferences',{backdropMode:'native'});
  assert.equal(applied.backdropStatus.requested,'native');assert.equal(applied.backdropStatus.effective,'snapshot');assert.match(applied.backdropStatus.reason,/无法启用/);
  assert.equal((await h.invoke('bootstrap')).backdropStatus.effective,'snapshot');
  assert.equal(await h.invoke('frost-area',{width:640,height:420,visible:true}),false);assert.equal(h.frost.shown,false);
  await h.invoke('expanded',false);h.finishCapture(0,'too late');await h.requests[0].done;
  assert.equal(h.frost.shown,false);assert.equal(await h.invoke('backdrop'),null);
  assert.equal(h.messages.filter(event=>event.channel==='corner:backdrop').length,0);
});

test('a native controller failure publishes fallback and starts a safe replacement capture',{timeout:3000},async t=>{
  const h=await fixture({settings:{backdropMode:'native'}});t.after(()=>h.dispose());
  await h.invoke('expanded',true);await h.invoke('frost-area',{width:640,height:420,visible:true});
  h.failNative();assert.equal(h.frost.shown,false);
  const fallback=h.messages.filter(event=>event.channel==='corner:backdrop-mode').at(-1).value;
  assert.deepEqual(plain({requested:fallback.requested,effective:fallback.effective}),{requested:'native',effective:'snapshot'});
  await h.waitForCapture(0);await h.invoke('expanded',false);h.finishCapture(0);await h.requests[0].done;
  assert.equal(h.frost.shown,false);assert.equal(h.messages.filter(event=>event.channel==='corner:backdrop').length,0);
});

test('saved native preference does not block renderer load or IPC while preparation is deferred',{timeout:3000},async t=>{
  let releasePrepare;
  const prepareWait=new Promise(resolve=>{releasePrepare=resolve;});
  const h=await fixture({settings:{backdropMode:'native'},prepareWait});t.after(()=>h.dispose());
  assert.equal(h.win.loadedURL,'corner://app/index.html');assert.equal(h.frostCalls.filter(([name])=>name==='prepare').length,1);
  const initial=await h.invoke('bootstrap');assert.equal(initial.settings.backdropMode,'native');assert.equal(initial.backdropStatus.effective,'snapshot');
  const opening=await h.invoke('expanded',true);assert.equal(opening.mode,'snapshot');assert.deepEqual(h.win.bounds,h.display.workArea);
  releasePrepare();await new Promise(resolve=>setImmediate(resolve));
  const status=h.messages.filter(event=>event.channel==='corner:backdrop-mode').at(-1).value;
  assert.equal(status.requested,'native');assert.equal(status.effective,'native');assert.ok(status.generation>opening.generation);
  await h.invoke('frost-area',{width:640,height:420,visible:true});assert.equal(h.frost.shown,true);
});

test('display origin changes reposition native glass even when its requested size is unchanged',{timeout:3000},async t=>{
  const h=await fixture({settings:{backdropMode:'native'}});t.after(()=>h.dispose());
  await h.invoke('expanded',true);await h.invoke('frost-area',{width:640,height:420,visible:true});
  const updates=h.frostCalls.filter(([name])=>name==='area').length;
  h.display.bounds={...h.display.bounds,x:100,y:-900};h.display.workArea={...h.display.workArea,x:100,y:-876};
  h.display.scaleFactor=2;
  h.screen.emit('display-metrics-changed');
  assert.deepEqual(h.frost.area,{x:100,y:-876,width:640,height:420,scaleFactor:2});assert.equal(h.frost.shown,true);
  assert.equal(h.frostCalls.filter(([name])=>name==='area').length,updates+1);assert.deepEqual(h.win.bounds,h.display.workArea);
});
