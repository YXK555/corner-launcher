const {app,BrowserWindow,BaseWindow,ipcMain,protocol,net,screen,globalShortcut,Tray,Menu,nativeImage,shell,dialog,desktopCapturer,session,nativeTheme}=require('electron');
const path=require('node:path');
const fs=require('node:fs/promises');
const {pathToFileURL}=require('node:url');
const {StateStore,validateState,resolveAsset,MAX_BYTES}=require('./state.cjs');
const {createShortcutService}=require('./services/shortcuts.cjs');
const {expandWindow,createBackdropLoader}=require('./window-state.cjs');
const {createNativeFrost}=require('./native-frost.cjs');
protocol.registerSchemesAsPrivileged([{scheme:'corner',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:false}}]);
app.setName('Corner Launcher');
app.setAppUserModelId('io.github.yxk555.cornerlauncher');
if(app.commandLine.hasSwitch('user-data-dir'))app.setPath('userData',path.resolve(app.commandLine.getSwitchValue('user-data-dir')));
const single=app.requestSingleInstanceLock();
if(!single){app.quit();}else{
  let win,tray,store,shortcuts,expanded=false,transition=false,quitting=false,dialogDepth=0;
  let preferences={alwaysOnTop:true,launchAtLogin:false,backdropMode:'snapshot'},currentDisplay,lastBackdrop=null,hotkeyAvailable=false;
  let transitionQueue=Promise.resolve();
  let backdropLoader,currentBackdropGeneration=0;
  let nativeFrost,nativeShown=false,modeVersion=0,lastFrostArea=null;
  let backdropStatus={requested:'snapshot',effective:'snapshot'};
  let quitAcknowledged;
  const rendererRoot=path.join(__dirname,'renderer');
  const emit=(event,...args)=>{if(win&&!win.isDestroyed())win.webContents.send('corner:'+event,...args);};
  const smallBounds=()=>({x:currentDisplay.bounds.x,y:currentDisplay.bounds.y,width:64,height:64});
  const backgroundStatus=()=>({...backdropStatus,generation:currentBackdropGeneration});
  function restartBackdrop(){
    nativeShown=false;nativeFrost?.hide({duration:0});
    if(!expanded){backdropLoader.cancel();currentBackdropGeneration=0;lastBackdrop=null;return;}
    currentBackdropGeneration=backdropStatus.effective==='native' ? backdropLoader.cancel() : backdropLoader.load(currentDisplay).generation;
    lastBackdrop={generation:currentBackdropGeneration,image:null,mode:backdropStatus.effective};
  }
  async function configureBackdrop(){
    const version=++modeVersion;
    const requested=preferences.backdropMode==='native'?'native':'snapshot';
    let effective='snapshot',reason;
    if(requested==='native'){
      if(!nativeFrost.supported)reason='原生磨砂需要 Windows 11 22H2 或更新版本，当前使用原有磨砂。';
      else if(!nativeFrost.failed && await nativeFrost.prepare())effective='native';
      else reason='原生磨砂暂时无法启用，已使用原有磨砂。';
    }
    if(version!==modeVersion)return backgroundStatus();
    const changed=backdropStatus.effective!==effective;
    backdropStatus={requested,effective,...(reason?{reason}:{})};
    if(changed)restartBackdrop();
    emit('backdrop-mode',backgroundStatus());
    return backgroundStatus();
  }
  function positionFrostArea(){
    if(!lastFrostArea || backdropStatus.effective!=='native')return false;
    const area=currentDisplay.workArea;
    return nativeFrost.setArea({x:area.x,y:area.y,width:Math.max(64,Math.min(area.width,Math.ceil(lastFrostArea.width))),height:Math.max(64,Math.min(area.height,Math.ceil(lastFrostArea.height))),scaleFactor:currentDisplay.scaleFactor});
  }
  function updateFrostArea(value){
    if(!value || !Number.isFinite(value.width) || !Number.isFinite(value.height) || typeof value.visible!=='boolean')throw Error('磨砂区域无效');
    if(backdropStatus.effective!=='native')return false;
    lastFrostArea={width:value.width,height:value.height};if(!positionFrostArea())return false;
    const visible=expanded && value.visible;
    if(visible!==nativeShown){
      nativeShown=visible;
      const duration=Number.isFinite(value.duration)?Math.max(0,Math.min(600,value.duration)):160;
      if(visible)nativeFrost.show({duration});else nativeFrost.hide({duration});
    }
    return true;
  }
  async function backdrop(display){
    let timeout;
    try{
      const thumbnailWidth=Math.min(1600,Math.round(display.size.width*display.scaleFactor));
      const thumbnailHeight=Math.round(thumbnailWidth*display.size.height/display.size.width);
      const sources=await Promise.race([
        desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:thumbnailWidth,height:thumbnailHeight},fetchWindowIcons:false}),
        new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Background capture timed out')),1200);})
      ]);
      const source=sources.find(s=>s.display_id===String(display.id));
      if(!source||source.thumbnail.isEmpty())return null;
      // Memory only. Never stored, logged, sent over the network or included in backups.
      const image=source.thumbnail;
      const actual=image.getSize(),area=display.workArea;
      const ratioX=actual.width/display.bounds.width,ratioY=actual.height/display.bounds.height;
      const crop={x:Math.max(0,Math.round((area.x-display.bounds.x)*ratioX)),y:Math.max(0,Math.round((area.y-display.bounds.y)*ratioY)),width:Math.min(actual.width,Math.round(area.width*ratioX)),height:Math.min(actual.height,Math.round(area.height*ratioY))};
      return {image:'data:image/jpeg;base64,'+image.crop(crop).toJPEG(78).toString('base64'),width:area.width,height:area.height};
    }catch{return null;}finally{clearTimeout(timeout);}
  }
  function setExpanded(value){
    if(typeof value!=='boolean')return Promise.reject(Error('窗口状态无效'));
    const operation=transitionQueue.catch(()=>{}).then(()=>{
      if(!win||win.isDestroyed())return null;
      if(value===expanded)return value?lastBackdrop:null;
      transition=true;
      try{
        if(value){
          currentDisplay=screen.getDisplayMatching(win.getBounds());
          expandWindow(win,currentDisplay.workArea);
          expanded=true;
          restartBackdrop();
        }else{
          nativeShown=false;nativeFrost?.hide({duration:0});
          backdropLoader.cancel();currentBackdropGeneration=0;
          expanded=false;win.setBounds(smallBounds());
          win.setAlwaysOnTop(preferences.alwaysOnTop!==false,'floating');
          if(preferences.alwaysOnTop===false)win.moveBottom();
          lastBackdrop=null;
        }
        return lastBackdrop;
      }finally{transition=false;}
    });transitionQueue=operation;return operation;
  }
  function toggle(fromHotkey=false){
    if(!win||win.isDestroyed())return;
    if(fromHotkey&&!expanded){
      currentDisplay=screen.getDisplayNearestPoint(screen.getCursorScreenPoint());win.setBounds(smallBounds());
    }
    win.show();emit('toggle');
  }
  async function withDialog(fn){dialogDepth++;try{return await fn();}finally{dialogDepth--;if(win&&!win.isDestroyed())win.focus();}}
  function trusted(event){
    if(event.sender!==win?.webContents||event.senderFrame!==win.webContents.mainFrame||!event.senderFrame.url.startsWith('corner://app/'))throw Error('不允许的调用来源');
  }
  function handle(channel,fn){ipcMain.handle('corner:'+channel,async(event,...args)=>{trusted(event);return fn(...args);});}
  function entryList(entries){if(!Array.isArray(entries)||entries.length>500)throw Error('应用列表无效');return entries;}
  async function setPreferences(value){
    const checked=validateState({settings:value,layout:{version:1,items:[],customApps:[],aliases:{}}}).settings;
    if(checked.launchAtLogin!==undefined&&checked.launchAtLogin!==preferences.launchAtLogin){
      if(!app.isPackaged&&checked.launchAtLogin)throw Error('开机启动在安装后的正式版本中可用');
      app.setLoginItemSettings({openAtLogin:checked.launchAtLogin,path:process.execPath,args:[]});
    }
    const previousMode=preferences.backdropMode;
    preferences={...preferences,...checked};
    if(!expanded){win.setAlwaysOnTop(preferences.alwaysOnTop!==false,'floating');if(preferences.alwaysOnTop===false)win.moveBottom();}
    if(previousMode!==preferences.backdropMode)await configureBackdrop();
    return {...preferences,backdropStatus:backgroundStatus()};
  }
  app.on('second-instance',()=>toggle(true));
  app.whenReady().then(async()=>{
    store=new StateStore(app.getPath('userData'));const initial=await store.load();
    preferences={...preferences,...initial.settings};
    currentDisplay=screen.getPrimaryDisplay();
    protocol.handle('corner',request=>{
      try{return net.fetch(pathToFileURL(resolveAsset(rendererRoot,request.url)).href);}catch{return new Response('Not found',{status:404});}
    });
    session.defaultSession.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
    session.defaultSession.setPermissionCheckHandler(()=>false);
    session.defaultSession.webRequest.onBeforeRequest((details,callback)=>callback({cancel:!details.url.startsWith('corner://app/')&&!details.url.startsWith('data:')&&!details.url.startsWith('file:')}));
    win=new BrowserWindow({...smallBounds(),title:'角落启动器',frame:false,transparent:true,backgroundColor:'#00000000',show:false,resizable:false,movable:false,skipTaskbar:true,hasShadow:false,alwaysOnTop:preferences.alwaysOnTop!==false,fullscreenable:false,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,spellcheck:false}});
    backdropLoader=createBackdropLoader(win,backdrop,value=>{
      if(!expanded || backdropStatus.effective!=='snapshot' || value.generation!==currentBackdropGeneration)return;
      lastBackdrop=value;emit('backdrop',value);
    });
    nativeFrost=createNativeFrost({BaseWindow,owner:win,onFailure:()=>{
      if(backdropStatus.effective!=='native')return;
      backdropStatus={requested:preferences.backdropMode,effective:'snapshot',reason:'原生磨砂暂时无法启用，已使用原有磨砂。'};
      restartBackdrop();emit('backdrop-mode',backgroundStatus());
    }});
    // Preparing the optional glass renderer must never delay the mascot or UI.
    configureBackdrop();
    shortcuts=createShortcutService({shell,app,nativeImage});
    win.setMenu(null);
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.webContents.on('will-navigate',event=>event.preventDefault());
    win.webContents.on('will-attach-webview',event=>event.preventDefault());
    win.webContents.on('render-process-gone',()=>{if(!quitting){nativeShown=false;nativeFrost.hide({duration:0});backdropLoader.cancel();currentBackdropGeneration=0;lastBackdrop=null;expanded=false;win.setBounds(smallBounds());win.reload();}});
    win.on('blur',()=>{setTimeout(()=>{if(win&&!win.isDestroyed()&&!win.isFocused()&&expanded&&!transition&&!dialogDepth)emit('dismiss');},150);});
    win.on('close',event=>{if(!quitting){event.preventDefault();emit('dismiss');}});
    handle('bootstrap',async()=>({...await store.load(),version:app.getVersion(),hotkeyAvailable,systemDark:nativeTheme.shouldUseDarkColors,backdropSupport:{native:nativeFrost.supported,...(!nativeFrost.supported?{reason:'需要 Windows 11 22H2 或更新版本'}:{})},backdropStatus:backgroundStatus()}));
    handle('save',value=>store.save(value));
    handle('ready-to-quit',()=>{quitAcknowledged?.();});
    handle('expanded',setExpanded);handle('backdrop',()=>lastBackdrop);
    handle('frost-area',updateFrostArea);
    handle('preferences',setPreferences);
    handle('scan',()=>shortcuts.scan());
    handle('pick',kind=>withDialog(async()=>{
      if(!['file','folder'].includes(kind))throw Error('选择类型无效');
      const result=await dialog.showOpenDialog(win,{title:kind==='folder'?'选择文件夹':'选择应用或文件',properties:kind==='folder'?['openDirectory']:['openFile','multiSelections']});
      if(result.canceled)return {entries:[]};return {entries:await shortcuts.pickEntries(result.filePaths)};
    }));
    handle('launch',(entry,options)=>shortcuts.launch(entry,{admin:options?.admin===true}));
    handle('reveal',entry=>shortcuts.reveal(entry));
    handle('inspect',entries=>shortcuts.inspect(entryList(entries)));
    handle('repair',entries=>shortcuts.repair(entryList(entries)));
    handle('icons',entries=>shortcuts.icons(entryList(entries)));
    handle('export',value=>withDialog(async()=>{
      const checked=validateState(value?.layout?value:{settings:preferences,layout:value});
      const target=await dialog.showSaveDialog(win,{title:'导出布局',defaultPath:'角落启动器-布局.json',filters:[{name:'JSON 布局',extensions:['json']}]});
      if(target.canceled||!target.filePath)return null;
      await fs.writeFile(target.filePath,JSON.stringify(checked,null,2),'utf8');return true;
    }));
    handle('import',()=>withDialog(async()=>{
      const result=await dialog.showOpenDialog(win,{title:'导入布局',properties:['openFile'],filters:[{name:'JSON 布局',extensions:['json']}]});
      if(result.canceled)return null;
      const file=result.filePaths[0];if((await fs.stat(file)).size>MAX_BYTES)throw Error('布局文件过大');
      const value=JSON.parse(await fs.readFile(file,'utf8'));
      return validateState(value?.layout?value:{settings:preferences,layout:value});
    }));
    hotkeyAvailable=globalShortcut.register('Alt+K',()=>toggle(true));
    let trayImage=nativeImage.createFromPath(path.join(rendererRoot,'assets','mascot-cat.png'));
    if(trayImage.isEmpty())trayImage=nativeImage.createFromPath(path.join(rendererRoot,'mascot-cat.png'));
    tray=new Tray(trayImage.resize({width:24,height:24}));
    tray.setToolTip('角落启动器 · Alt+K');
    tray.setContextMenu(Menu.buildFromTemplate([{label:'展开 / 收起',click:()=>toggle(true)},{type:'separator'},{label:'退出角落启动器',click:()=>app.quit()}]));
    tray.on('click',()=>toggle(true));
    screen.on('display-removed',()=>{currentDisplay=screen.getPrimaryDisplay();if(expanded)emit('dismiss');else win.setBounds(smallBounds());});
    screen.on('display-metrics-changed',()=>{currentDisplay=screen.getDisplayNearestPoint({x:win.getBounds().x,y:win.getBounds().y});win.setBounds(expanded?currentDisplay.workArea:smallBounds());if(expanded)positionFrostArea();});
    win.once('ready-to-show',()=>{if(!transition&&!expanded){win.showInactive();if(preferences.alwaysOnTop===false)win.moveBottom();}});
    await win.loadURL('corner://app/index.html');
  }).catch(error=>{dialog.showErrorBox('角落启动器无法启动',error.message);quitting=true;app.quit();});
  app.on('window-all-closed',()=>{});
  app.on('before-quit',event=>{
    if(quitting)return;
    event.preventDefault();quitting=true;globalShortcut.unregisterAll();
    backdropLoader?.cancel();
    nativeFrost?.destroy();
    const flushed=new Promise(resolve=>{const timer=setTimeout(resolve,2000);quitAcknowledged=()=>{clearTimeout(timer);resolve();};emit('before-quit');});
    flushed.then(()=>store?.pending).catch(()=>{}).finally(()=>app.quit());
  });
}
