const {contextBridge,ipcRenderer,webUtils}=require('electron');
const invoke=(channel,...args)=>ipcRenderer.invoke('corner:'+channel,...args);
const subscribe=(channel,callback)=>{
  if(typeof callback!=='function')return ()=>{};
  const listener=(_event,...args)=>callback(...args);ipcRenderer.on('corner:'+channel,listener);
  return ()=>ipcRenderer.removeListener('corner:'+channel,listener);
};
contextBridge.exposeInMainWorld('corner',{
  bootstrap:()=>invoke('bootstrap'),save:value=>invoke('save',value),
  scan:()=>invoke('scan'),pick:kind=>invoke('pick',kind),
  launch:(entry,options)=>invoke('launch',entry,options),reveal:entry=>invoke('reveal',entry),
  inspect:entries=>invoke('inspect',entries),repair:entries=>invoke('repair',entries),
  icons:entries=>invoke('icons',entries),
  exportLayout:value=>invoke('export',value),importLayout:()=>invoke('import'),
  setExpanded:value=>invoke('expanded',value),getBackdrop:()=>invoke('backdrop'),
  setPreferences:settings=>invoke('preferences',settings),
  onToggle:callback=>subscribe('toggle',callback),onDismiss:callback=>subscribe('dismiss',callback),
  onBackdrop:callback=>subscribe('backdrop',callback),
  onBackdropMode:callback=>subscribe('backdrop-mode',callback),setFrostArea:value=>invoke('frost-area',value),
  onBeforeQuit:callback=>subscribe('before-quit',callback),readyToQuit:()=>invoke('ready-to-quit'),
  getFilePath:file=>webUtils.getPathForFile(file)
});
