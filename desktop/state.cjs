const fs=require('node:fs/promises');
const path=require('node:path');
const MAX_BYTES=16*1024*1024;
const forbiddenKeys=new Set(['__proto__','prototype','constructor']);
function plain(v){return v!==null&&typeof v==='object'&&!Array.isArray(v);}
function text(v,max=4096){if(typeof v!=='string'||v.length>max||/[\u0000-\u0008\u000b-\u001f]/.test(v))throw Error('配置包含无效文字');return v;}
function validateState(input){
  if(!plain(input)||!plain(input.layout)||!plain(input.settings))throw Error('配置格式不正确');
  if(JSON.stringify(input).length>MAX_BYTES)throw Error('配置文件过大');
  const data=input.layout;
  if(data.version!==1||!Array.isArray(data.customApps)||data.customApps.length>500||!Array.isArray(data.items)||data.items.length>500)throw Error('布局版本或数量不正确');
  const registry=new Set();
  const customApps=data.customApps.map(a=>{
    if(!plain(a)||typeof a.id!=='string'||!/^custom-[\w-]{1,100}$/.test(a.id)||registry.has(a.id))throw Error('应用标识重复或无效');
    registry.add(a.id);
    if(!['file','folder','url'].includes(a.kind))throw Error('应用类型不支持');
    const target=text(a.target,32768),name=text(a.name,160).trim();
    if(!name)throw Error('应用名称不能为空');
    if(a.kind==='url'){
      let url;try{url=new URL(target);}catch{throw Error('网址无效');}
      if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('仅支持 HTTP/HTTPS 网址');
    }else if(!target||!/^(?:[a-z]:[\\/]|\\\\)/i.test(target))throw Error('请选择完整的本地路径');
    const result={id:a.id,name,kind:a.kind,target,needsRelink:a.needsRelink===true};
    for(const key of ['resolvedTarget','arguments','workingDirectory','identity','shortcutName','source','iconLocation'])if(typeof a[key]==='string')result[key]=text(a[key],32768);
    if(typeof a.icon==='string'&&/^data:image\/png;base64,[a-z0-9+/=]+$/i.test(a.icon)&&a.icon.length<200000)result.icon=a.icon;
    return result;
  });
  const referenced=new Set(),groups=new Set();
  const appRef=ref=>{
    if(!plain(ref)||ref.type!=='app'||typeof ref.id!=='string'||!/^custom-[\w-]{1,100}$/.test(ref.id)||!registry.has(ref.id)||referenced.has(ref.id))throw Error('布局含重复或无效应用');
    referenced.add(ref.id);return {id:ref.id,type:'app'};
  };
  const items=data.items.flatMap(item=>{
    if(item?.type==='app')return [appRef(item)];
    if(!plain(item)||item.type!=='group'||typeof item.id!=='string'||!/^group-[\w-]{1,100}$/.test(item.id)||groups.has(item.id)||!Array.isArray(item.children)||item.children.length>500)throw Error('分组无效');
    groups.add(item.id);const children=item.children.map(appRef);
    if(children.length<2)return children;
    return [{id:item.id,type:'group',name:text(item.name,40).trim()||'新分组',children}];
  });
  if(referenced.size>500)throw Error('最多保存 500 个入口');
  const aliases={};
  if(plain(data.aliases))for(const [key,value] of Object.entries(data.aliases)){if(!forbiddenKeys.has(key)&&registry.has(key))aliases[key]=text(value,100);}
  const settings={};
  const ranges={iconSize:[36,80],spacing:[8,36],textSize:[10,16],blur:[0,30],pigTransparency:[0,100],speed:[70,150],merge:[45,85]};
  for(const [key,[min,max]]of Object.entries(ranges))if(Number.isFinite(input.settings[key]))settings[key]=Math.max(min,Math.min(max,input.settings[key]));
  for(const key of ['alwaysOnTop','launchAtLogin','autoRepair','showNames'])if(typeof input.settings[key]==='boolean')settings[key]=input.settings[key];
  for(const [key,values]of Object.entries({mascot:['pig','rabbit','cat','bear','duck','panda','fox'],cover:['mosaic','stack'],textColor:['auto','light','dark'],backdropMode:['snapshot','native']}))if(values.includes(input.settings[key]))settings[key]=input.settings[key];
  return {settings,layout:{version:1,items,customApps,aliases}};
}
class StateStore{
  constructor(directory){this.directory=directory;this.file=path.join(directory,'launcher-state.json');this.pending=Promise.resolve();}
  async load(){
    for(const [file,recovered]of [[this.file,false],[this.file+'.bak',true]]){
      try{
        if((await fs.stat(file)).size>MAX_BYTES)continue;
        return {...validateState(JSON.parse(await fs.readFile(file,'utf8'))),firstRun:false,recovered};
      }catch{}
    }
    return {settings:null,layout:null,firstRun:true};
  }
  save(value){
    const checked=validateState(value),serialized=JSON.stringify(checked,null,2);
    const next=this.pending.catch(()=>{}).then(async()=>{
      await fs.mkdir(this.directory,{recursive:true});
      try{validateState(JSON.parse(await fs.readFile(this.file,'utf8')));await fs.copyFile(this.file,this.file+'.bak');}catch{}
      const temporary=this.file+'.tmp';await fs.writeFile(temporary,serialized,'utf8');await fs.rename(temporary,this.file);
    });this.pending=next;return next;
  }
}
function resolveAsset(root,address){
  const url=new URL(address);
  if(url.protocol!=='corner:'||url.hostname!=='app')throw Error('Invalid origin');
  const relative=decodeURIComponent(url.pathname).replace(/^\/+/, '')||'index.html';
  if(relative.includes('\0')||relative.includes('\\')||relative.includes(':'))throw Error('Invalid path');
  const result=path.resolve(root,relative),base=path.resolve(root)+path.sep;
  if(!result.startsWith(base))throw Error('Outside renderer');
  return result;
}
module.exports={StateStore,validateState,resolveAsset,MAX_BYTES};
