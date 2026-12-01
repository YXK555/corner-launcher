// Layout validation and search are shared with the renderer's domain checks.
const LauncherData = (() => {
  const normalize = text => String(text).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const searchCache = new Map();
  function matches(name,alias,query) {
    const key=name+'\n'+alias;
    if(!searchCache.has(key)) {
      const syllables=pinyinPro.pinyin(name,{toneType:'none',type:'array'});
      searchCache.set(key,[name,alias,syllables.join(''),syllables.map(part=>part[0] || '').join('')].map(normalize));
      if(searchCache.size>2000)searchCache.delete(searchCache.keys().next().value);
    }
    return searchCache.get(key).some(candidate=>candidate.includes(normalize(query)));
  }
  function webURL(value) {
    const url=new URL(value);
    if(!['https:','http:'].includes(url.protocol) || !url.hostname || url.username || url.password)throw new Error('网址需要以 https:// 或 http:// 开头，且不包含账号密码');
    return url.href;
  }
  function localPath(value) {
    const path=String(value || '').trim().replace(/^"(.*)"$/,'$1');
    if(!/^(?:[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/i.test(path) || /[\r\n\x00]/.test(path))return null;
    return path;
  }
  function targetKey(app) { return app.kind+'|'+(app.kind==='url'?webURL(app.target):String(app.target).replace(/\//g,'\\').toLowerCase()); }
  function safeIcon(value) { return typeof value==='string' && value.length<=350000 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value) ? value : undefined; }
  function metadata(app) {
    const result={};
    for(const key of ['source','resolvedTarget','arguments','identity','shortcutName','workingDirectory','iconLocation']) {
      if(typeof app[key]==='string' && app[key].length<=32768 && !/[\x00]/.test(app[key]))result[key]=app[key];
    }
    const icon=safeIcon(app.icon);if(icon)result.icon=icon;
    return result;
  }
  function validateLayout(value,builtin=[]) {
    const fail=message=>{throw new Error(message);};
    const string=(text,max=200)=>typeof text==='string' && text.trim().length>0 && text.length<=max && !/[\x00]/.test(text);
    if(!value || value.version!==1 || !Array.isArray(value.items) || !Array.isArray(value.customApps))fail('不是支持的布局文件');
    if(value.items.length>500 || value.customApps.length>500)fail('布局最多支持 500 个项目');
    const registry=new Set(builtin.map(app=>app.id));
    const customApps=value.customApps.map(app=>{
      if(!app || !/^custom-[\w-]{1,100}$/.test(app.id) || registry.has(app.id) || !string(app.name,160) || !['file','folder','url'].includes(app.kind) || !string(app.target,32768))fail('快捷方式信息不完整或重复');
      registry.add(app.id);
      if(app.kind==='url')webURL(app.target);
      else if(!localPath(app.target))fail('文件和文件夹需要完整的本地路径');
      return {id:app.id,name:app.name.trim(),kind:app.kind,target:app.target,needsRelink:app.needsRelink===true,...metadata(app)};
    });
    const used=new Set();let total=0;
    function item(value,inGroup=false) {
      if(!value || !string(value.id,110) || used.has(value.id) || ++total>1000)fail('布局包含重复项目或项目过多');
      used.add(value.id);
      if(value.type==='app' && registry.has(value.id))return {id:value.id,type:'app'};
      if(!inGroup && value.type==='group' && /^group-[\w-]{1,100}$/.test(value.id) && string(value.name,40) && Array.isArray(value.children) && value.children.length<=500)return {id:value.id,type:'group',name:value.name.trim(),children:value.children.map(child=>item(child,true))};
      fail('布局含未知快捷方式或嵌套分组');
    }
    const items=value.items.map(entry=>item(entry));
    if(!value.aliases || typeof value.aliases!=='object' || Array.isArray(value.aliases))fail('搜索简称格式不正确');
    const aliases=Object.fromEntries(Object.entries(value.aliases).map(([id,alias])=>{
      if(!registry.has(id) || typeof alias!=='string' || alias.length>100)fail('搜索简称信息不完整');
      return [id,alias.trim()];
    }));
    return {version:1,items,customApps,aliases};
  }
  class History {
    constructor(value,limit=50){this.snapshot=this.capture(value);this.past=[];this.future=[];this.limit=limit;}
    capture(value){
      // Image strings are immutable: each record can retain references instead of
      // copying every base64 image into another serialized layout.
      const icons=[];
      const customApps=value.customApps?.map(app=>{
        icons.push(typeof app.icon==='string'?app.icon:undefined);
        if(typeof app.icon!=='string')return app;
        const {icon,...metadata}=app;return metadata;
      });
      return {json:JSON.stringify(customApps?{...value,customApps}:value),icons};
    }
    restore(snapshot){
      const value=JSON.parse(snapshot.json);
      snapshot.icons.forEach((icon,index)=>{if(icon!==undefined)value.customApps[index].icon=icon;});
      return value;
    }
    // Native icon hydration updates the current record without adding an undo step.
    get current(){return JSON.stringify(this.restore(this.snapshot));}
    set current(value){this.snapshot=this.capture(JSON.parse(value));}
    commit(value){
      const next=this.capture(value);
      if(next.json===this.snapshot.json && next.icons.length===this.snapshot.icons.length && next.icons.every((icon,index)=>icon===this.snapshot.icons[index]))return false;
      this.past.push(this.snapshot);if(this.past.length>this.limit)this.past.shift();
      this.snapshot=next;this.future=[];return true;
    }
    undo(){if(!this.past.length)return null;this.future.push(this.snapshot);this.snapshot=this.past.pop();return this.restore(this.snapshot);}
    redo(){if(!this.future.length)return null;this.past.push(this.snapshot);this.snapshot=this.future.pop();return this.restore(this.snapshot);}
  }
  return {matches,webURL,localPath,targetKey,safeIcon,metadata,validateLayout,History};
})();
const svg=body=>`<svg class="app-icon" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
const icons={
  folder:svg('<path d="M5 15a5 5 0 0 1 5-5h16l7 7h20a6 6 0 0 1 6 6v30H5z" fill="#efb43b"/><path d="M5 25h54v26a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5z" fill="#ffd16e"/>'),
  file:svg('<path d="M14 5h24l12 13v40H14z" fill="#e8eff8"/><path d="M38 5v14h12" fill="#a6c6e4"/><path d="M23 30h18M23 39h18M23 48h12" stroke="#6b8caa" stroke-width="3"/>'),
  url:svg('<circle cx="32" cy="32" r="27" fill="#589bc8"/><circle cx="32" cy="32" r="22" stroke="#e9f8ff" stroke-width="2"/><ellipse cx="32" cy="32" rx="11" ry="22" stroke="#e9f8ff" stroke-width="2"/><path d="M11 25h42M11 39h42" stroke="#e9f8ff" stroke-width="2"/>')
};
const apps=[];
let customApps=[];
let aliases={};
let layoutHistory=null;
let searchTimer;
let composingSearch=false;
let detailItem=null;
function layoutState(){return {version:1,items,customApps,aliases};}
function restoreLayout(state){const groupId=currentGroup?.id;items=state.items;customApps=state.customApps;aliases=state.aliases;appById.clear();for(const app of customApps)appById.set(app.id,app);currentGroup=items.find(item=>item.type==='group' && item.id===groupId)||null;}
function loadLayout(){layoutHistory=new LauncherData.History(layoutState());}
function writeLayout(){queueNativeSave();}
function persistLayout(){if(layoutHistory?.commit(layoutState()))writeLayout();syncHistoryControls();}
if(typeof module!=='undefined' && module.exports)module.exports=LauncherData;
