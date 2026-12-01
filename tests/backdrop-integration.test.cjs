const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const state=require('../desktop/state.cjs');
const windowState=require('../desktop/window-state.cjs');
const source=fs.readFileSync(path.join(__dirname,'../desktop/main.cjs'),'utf8');

// Execute the real main module and real capture-generation controller. Only OS
// surfaces and persistence are replaced; IPC calls still cross its trusted gate.
async function fixture({settings={}}={}) {
  const handlers=new Map(),messages=[],captures=[],waiting=[],requests=[];
  const display={id:2,bounds:{x:-1600,y:0,width:1600,height:900},size:{width:1600,height:900},workArea:{x:-1600,y:24,width:1600,height:836},scaleFactor:1};
  let startup,win,stored={settings,layout:{version:1,items:[],customApps:[],aliases:{}},firstRun:true};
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
  class Store {
    constructor(){this.pending=Promise.resolve();}
    async load(){return {...state.validateState(stored),firstRun:stored.firstRun};}
    async save(value){stored={...state.validateState(value),firstRun:false};}
  }
  const app=new EventEmitter();
  Object.assign(app,{isPackaged:true,commandLine:{hasSwitch:()=>false},setName(){},setAppUserModelId(){},requestSingleInstanceLock:()=>true,getPath:()=>'/mock/user-data',getVersion:()=>'test',setLoginItemSettings(){},quit(){},whenReady(){return {then(callback){startup=Promise.resolve().then(callback);return startup;}};}});
  class Tray extends EventEmitter {setToolTip(){} setContextMenu(){}}
  const image={isEmpty:()=>false,resize(){return this;}};
  const electron={app,BrowserWindow:Window,ipcMain:{handle:(name,callback)=>handlers.set(name,callback)},protocol:{registerSchemesAsPrivileged(){},handle(){}},net:{},screen:Object.assign(new EventEmitter(),{getPrimaryDisplay:()=>display,getDisplayMatching:()=>display,getDisplayNearestPoint:()=>display,getCursorScreenPoint:()=>({x:-1000,y:100})}),globalShortcut:{register:()=>true,unregisterAll(){}},Tray,Menu:{buildFromTemplate:value=>value},nativeImage:{createFromPath:()=>image},shell:{},dialog:{showErrorBox(){}},nativeTheme:{shouldUseDarkColors:true},session:{defaultSession:{setPermissionRequestHandler(){},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}}},desktopCapturer:{getSources(){return new Promise(resolve=>{captures.push({resolve});for(const notify of waiting.splice(0))notify();});}}};
  const dependencies={electron,'./state.cjs':{...state,StateStore:Store},'./services/shortcuts.cjs':{createShortcutService:()=>({})},'./window-state.cjs':{...windowState,createBackdropLoader(...args){const loader=windowState.createBackdropLoader(...args);return {cancel:()=>loader.cancel(),load(display){const request=loader.load(display);requests.push(request);return request;}};}}};
  vm.runInNewContext(source,{require:name=>Object.hasOwn(dependencies,name)?dependencies[name]:require(name),__dirname:path.join(__dirname,'../desktop'),process:{execPath:'C:\\Mock\\Corner.exe'},Buffer,Promise,setTimeout,clearTimeout,Response,console},{filename:'desktop/main.cjs'});
  await startup;
  const invoke=(name,...args)=>handlers.get('corner:'+name)({sender:win.webContents,senderFrame:win.webContents.mainFrame},...args);
  const waitForCapture=async index=>{while(!captures[index])await new Promise(resolve=>waiting.push(resolve));};
  const finishCapture=(index,label='screen')=>captures[index].resolve([{display_id:String(display.id),thumbnail:{isEmpty:()=>false,getSize:()=>({width:1600,height:900}),crop:()=>({toJPEG:()=>Buffer.from(label)})}}]);
  return {invoke,win,display,screen:electron.screen,messages,captures,requests,waitForCapture,finishCapture,
    async dispose(){await invoke('expanded',false);for(const capture of captures)capture.resolve([]);await Promise.allSettled(requests.map(request=>request.done));}
  };
}

test('main expansion completes before its snapshot capture',{timeout:3000},async t=>{
  const h=await fixture();t.after(()=>h.dispose());
  const initial=await h.invoke('bootstrap');
  assert.equal(initial.firstRun,true);
  const opened=await h.invoke('expanded',true);
  assert.equal(opened.image,null);assert.ok(Number.isInteger(opened.generation));
  assert.deepEqual(h.win.bounds,h.display.workArea);assert.equal(h.win.visible,true);
  await h.waitForCapture(0);assert.equal(h.messages.filter(event=>event.channel==='corner:backdrop').length,0);
  h.finishCapture(0);await h.requests[0].done;
  const delivered=h.messages.find(event=>event.channel==='corner:backdrop').value;
  assert.equal(delivered.generation,opened.generation);assert.match(delivered.image,/^data:image\/jpeg;base64,/);
  assert.equal((await h.invoke('backdrop')).image,delivered.image);assert.deepEqual(h.win.protection,[true,false]);
});

test('main collapse discards a pending frame and preserves the visible mascot',{timeout:3000},async t=>{
  const h=await fixture();t.after(()=>h.dispose());
  await h.invoke('expanded',true);await h.waitForCapture(0);
  assert.equal(await h.invoke('expanded',false),null);
  assert.deepEqual(h.win.bounds,{x:-1600,y:0,width:64,height:64});assert.equal(h.win.visible,true);
  h.finishCapture(0,'stale');await h.requests[0].done;
  assert.equal(await h.invoke('backdrop'),null);
  assert.equal(h.messages.filter(event=>event.channel==='corner:backdrop').length,0);
  assert.deepEqual(h.win.protection,[true,false]);
});

test('main rapid reopen publishes only the current generation without blocking expansion',{timeout:3000},async t=>{
  const h=await fixture();t.after(()=>h.dispose());
  const first=await h.invoke('expanded',true);await h.waitForCapture(0);
  await h.invoke('expanded',false);
  const reopened=await h.invoke('expanded',true);
  assert.ok(reopened.generation>first.generation);assert.deepEqual(h.win.bounds,h.display.workArea);
  assert.equal(reopened.image,null);assert.equal(h.captures.length,1);
  h.finishCapture(0,'stale');await h.requests[0].done;
  await h.waitForCapture(1);
  assert.equal(h.messages.filter(event=>event.channel==='corner:backdrop').length,0);
  h.finishCapture(1,'current');await h.requests[1].done;
  const frames=h.messages.filter(event=>event.channel==='corner:backdrop');
  assert.equal(frames.length,1);assert.equal(frames[0].value.generation,reopened.generation);
  assert.equal(frames[0].value.image,'data:image/jpeg;base64,'+Buffer.from('current').toString('base64'));
  assert.deepEqual(h.win.protection,[true,false,true,false]);
});

test('legacy native preference is ignored and the app still expands with a snapshot',{timeout:3000},async t=>{
  const h=await fixture({settings:{backdropMode:'native',blur:18}});t.after(()=>h.dispose());
  const initial=await h.invoke('bootstrap');
  assert.equal(initial.settings.backdropMode,undefined);assert.equal(initial.settings.blur,18);
  assert.equal(initial.backdropSupport,undefined);assert.equal(initial.backdropStatus,undefined);
  assert.equal(h.win.loadedURL,'corner://app/index.html');
  const opened=await h.invoke('expanded',true);assert.equal(opened.image,null);assert.equal(opened.mode,undefined);
  await h.waitForCapture(0);h.finishCapture(0,'legacy');await h.requests[0].done;
  const frame=h.messages.find(event=>event.channel==='corner:backdrop').value;
  assert.equal(frame.generation,opened.generation);assert.match(frame.image,/^data:image\/jpeg;base64,/);
});
