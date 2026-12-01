const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {StateStore,validateState,resolveAsset}=require('../desktop/state.cjs');
const state=()=>({settings:{alwaysOnTop:true,launchAtLogin:false},layout:{version:1,items:[{id:'custom-one',type:'app'}],customApps:[{id:'custom-one',name:'Editor',kind:'file',target:'C:\\Apps\\Editor.lnk'}],aliases:{}}});
test('preserves either supported backdrop preference and rejects unknown modes',()=>{
  for(const mode of ['snapshot','native']){const value=state();value.settings.backdropMode=mode;assert.equal(validateState(value).settings.backdropMode,mode);}
  const value=state();value.settings.backdropMode='untrusted';assert.equal(validateState(value).settings.backdropMode,undefined);
});
test('rejects duplicate references and executable URL protocols',()=>{
  const value=state();value.layout.items.push(value.layout.items[0]);assert.throws(()=>validateState(value));
  const bad=state();bad.layout.customApps[0].kind='url';bad.layout.customApps[0].target='javascript:alert(1)';assert.throws(()=>validateState(bad));
});
test('allows missing-target records for repair without losing layout',()=>{
  const value=state();value.layout.customApps[0].target='C:\\Missing\\Editor.exe';
  assert.equal(validateState(value).layout.items[0].id,'custom-one');
});
test('bounds groups and normalizes single members',()=>{
  const value=state();value.layout.items=[{id:'group-one',type:'group',name:'Work',children:value.layout.items}];
  assert.deepEqual(validateState(value).layout.items,[{id:'custom-one',type:'app'}]);
});
test('atomic serialized writes keep newest state and recover valid backup',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'corner-state-test-'));
  try{
    const store=new StateStore(dir);assert.equal((await store.load()).firstRun,true);
    const a=state(),b=state();b.layout.customApps[0].name='Newest';
    await Promise.all([store.save(a),store.save(b)]);
    assert.equal((await store.load()).layout.customApps[0].name,'Newest');
    await fs.writeFile(path.join(dir,'launcher-state.json'),'{bad');
    const recovered=await store.load();assert.equal(recovered.layout.customApps[0].name,'Editor');assert.equal(recovered.recovered,true);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('asset URLs cannot read outside packaged renderer',()=>{
  const root=path.resolve('desktop/renderer');
  assert.equal(resolveAsset(root,'corner://app/index.html'),path.join(root,'index.html'));
  for(const url of ['https://evil.test/index.html','corner://evil/index.html','corner://app/%2e%2e%2fmain.cjs'])assert.throws(()=>resolveAsset(root,url));
});
