const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const source=fs.readFileSync(path.join(__dirname,'../desktop/renderer/interactions.js'),'utf8');

// Execute the real input handlers and drag loop with deterministic DOM geometry
// and a manually advanced frame clock; no browser or running app is involved.
function harness(count=3) {
  const frames=new Map(),nodes=new Map(),metrics={rectReads:0,applied:[],saved:[],renders:[]};
  let nextFrame=0,now=0,resizeCallback;
  function element(id='') {
    const classes=new Set(),listeners=new Map();
    const node={id,style:{setProperty(key,value){this[key]=value;}},dataset:{},value:'',open:false,hidden:false,isConnected:true,
      classList:{add(...names){names.forEach(name=>classes.add(name));},remove(...names){names.forEach(name=>classes.delete(name));},contains:name=>classes.has(name),toggle(name,value){if(value===undefined)value=!classes.has(name);value?classes.add(name):classes.delete(name);return value;}},
      addEventListener(type,callback){listeners.set(type,callback);},removeEventListener(type){listeners.delete(type);},
      dispatch(type,event={}){return listeners.get(type)?.(event);},setAttribute(){},removeAttribute(){},getAnimations:()=>[],focus(){},
      getBoundingClientRect:()=>({left:0,top:0,right:400,bottom:300,width:400,height:300}),
      querySelector:()=>null,querySelectorAll:()=>[],remove(){this.isConnected=false;},
      setPointerCapture(){this.captured=true;},hasPointerCapture(){return !!this.captured;},releasePointerCapture(){this.captured=false;}};
    return node;
  }
  const cells=Array.from({length:count},(_,index)=>{
    const node=element(),surface=element();node.dataset.id='custom-'+index;
    node.rect={left:index*100,top:0,width:100,height:96,right:index*100+100,bottom:96};
    node.getBoundingClientRect=()=>{metrics.rectReads++;return {...node.rect};};
    // Preview transforms affect the surface only, not the cell's stable slot.
    surface.getBoundingClientRect=()=>({...node.rect,left:node.rect.left+300,top:12});
    node.querySelector=()=>surface;
    node.cloneNode=()=>{const ghost=element(),icon=element();ghost.querySelector=()=>icon;return ghost;};
    return node;
  });
  const get=id=>{if(!nodes.has(id))nodes.set(id,element(id));return nodes.get(id);};
  get('grid').querySelectorAll=selector=>selector==='.app'?cells:cells.filter(cell=>cell.classList.contains('swap-target')||cell.classList.contains('merge-target'));
  get('grid').children=cells;
  const document={getElementById:get,querySelector:()=>get('toolbar'),querySelectorAll:()=>[],body:{append(){}},documentElement:{style:{setProperty(){}}},addEventListener(){}};
  const window={corner:{setExpanded:async()=>null},addEventListener(){}};
  const context=vm.createContext({document,window,apps:[],crypto,matchMedia:()=>({matches:false}),innerWidth:1440,innerHeight:900,
    performance:{now:()=>++now},requestAnimationFrame(callback){const id=++nextFrame;frames.set(id,callback);return id;},cancelAnimationFrame:id=>frames.delete(id),
    ResizeObserver:class{constructor(callback){resizeCallback=callback;}observe(){}},
    setTimeout,clearTimeout,nativeReady:true,settingsDesiredOpen:false,
    beginBackdropOpening(){},stopBackdropUpdates(){},acceptBackdropGeneration(){},clearBackdrop(){},cancelSearch(){},resetSearch(){},
    setSettingsOpen(){},setModalOpen:async()=>{},queueNativeSave(){},
    metrics});
  vm.runInContext(source,context);
  const model=cells.map(cell=>({id:cell.dataset.id,type:'app'}));context.model=model;
  vm.runInContext(`
    items=model;opened=true;openRequested=true;
    applySettings=()=>metrics.applied.push({...settings});
    saveSettings=()=>metrics.saved.push({...settings});
    render=before=>metrics.renders.push(before);
    hideContextMenu=()=>{};updateGuide=()=>{};
    animate=()=>({finished:Promise.resolve(),cancel(){}});
    animateFrost=()=>({finished:Promise.resolve(),cancel(){}});
  `,context);
  const api=vm.runInContext('({beginDrag,moveDrag,releaseDrag,finishDrag,setOpen,updateFrostBounds,get settings(){return settings;},get drag(){return drag;},get items(){return items;}})',context);
  const event=(x,y=27)=>({button:0,pointerId:1,clientX:x,clientY:y,preventDefault(){}});
  return {api,cells,metrics,frames,get,
    input(key,value,type='range'){get('settingsDialog').dispatch('input',{target:{dataset:{setting:key},value:String(value),type}});},
    change(){get('settingsDialog').dispatch('change',{target:{dataset:{setting:'spacing'}}});},
    start(){api.beginDrag(event(50),model[0],cells[0]);metrics.rectReads=0;},
    move(x){api.moveDrag(event(x));},release(x){api.releaseDrag(event(x));},
    resize(){resizeCallback();},
    frame(){now+=16;const pending=[...frames];for(const [id,callback] of pending){if(!frames.delete(id))continue;callback(now);}}
  };
}

test('spacing bursts apply the latest value once per frame without reading icon positions',t=>{
  const h=harness(100);
  for(let index=0;index<120;index++)h.input('spacing',8+index%29);
  h.frame();
  t.diagnostic(JSON.stringify({events:120,icons:100,iconRectReads:h.metrics.rectReads,settingApplications:h.metrics.applied.length}));
  assert.equal(h.api.settings.spacing,11);
  assert.equal(h.metrics.applied.at(-1).spacing,11);
  assert.equal(h.metrics.applied.length,1);
  assert.equal(h.metrics.saved.length,1);
  assert.equal(h.metrics.rectReads,0);
});

test('cover changes retain the position snapshot used by the existing layout animation',()=>{
  const h=harness();h.input('cover','stack','select-one');h.frame();
  assert.equal(h.metrics.renders.length,1);
  assert.equal(h.metrics.renders[0].get('custom-1').left,100);
  assert.equal(h.metrics.applied.at(-1).cover,'stack');
});

test('change commits the last slider value before a queued frame',()=>{
  const h=harness();h.input('spacing',31);h.change();
  assert.equal(h.metrics.applied.at(-1)?.spacing,31);
  assert.equal(h.frames.size,0);
  h.frame();assert.equal(h.metrics.applied.length,1);
});

test('closing flushes pending settings and leaves no delayed layout work',async()=>{
  const h=harness();h.input('spacing',32);await h.api.setOpen(false);
  assert.equal(h.metrics.saved.at(-1).spacing,32);
  assert.equal(h.metrics.applied.at(-1).spacing,32);
  assert.equal(h.frames.size,0);
  const applied=h.metrics.applied.length;h.frame();assert.equal(h.metrics.applied.length,applied);
});

test('reset discards a queued slider update and saves the restored defaults once',()=>{
  const h=harness(),defaults={...h.api.settings};
  h.input('spacing',32);h.input('blur',29);h.get('resetSettings').onclick();
  assert.deepEqual({...h.api.settings},defaults);
  assert.equal(h.metrics.applied.length,1);assert.equal(h.metrics.saved.length,1);
  assert.equal(h.frames.size,0);
  h.frame();assert.equal(h.metrics.applied.length,1);assert.deepEqual({...h.metrics.saved[0]},defaults);
});

test('drag bursts hit-test at most once per frame while retaining the latest target',t=>{
  const h=harness(100);h.start();
  for(let frame=0;frame<10;frame++) {
    for(let input=0;input<12;input++)h.move(150+(frame*12+input)%25);
    h.frame();
  }
  t.diagnostic(JSON.stringify({events:120,frames:10,icons:100,iconRectReads:h.metrics.rectReads}));
  assert.equal(h.api.drag.target.id,'custom-1');
  assert.equal(h.api.drag.mode,'merge');
  assert.ok(h.metrics.rectReads<=1000,`too many geometry reads: ${h.metrics.rectReads}`);
});

test('pointer release uses its final location even before the next animation frame',()=>{
  const h=harness();h.start();h.move(150);h.frame();
  assert.equal(h.api.drag.target.id,'custom-1');
  h.release(250);
  const group=h.api.items.find(item=>item.type==='group');
  assert.deepEqual(Array.from(group.children,item=>item.id),['custom-2','custom-0']);
  assert.equal(h.api.items[0].id,'custom-1');
  assert.equal(h.frames.size,0);
});

test('cancelling or closing a pending drag never applies its queued target',async()=>{
  for(const close of [false,true]) {
    const h=harness();h.start();h.move(150);
    if(close)await h.api.setOpen(false);else await h.api.finishDrag(true);
    assert.deepEqual(Array.from(h.api.items,item=>item.id),['custom-0','custom-1','custom-2']);
    assert.equal(h.api.drag,null);assert.equal(h.frames.size,0);
    h.frame();assert.ok(h.cells.every(cell=>!cell.classList.contains('merge-target')));
  }
});

test('layout changes recompute a stationary pointer against stable cells, not preview transforms',()=>{
  const h=harness();h.start();h.move(150);h.frame();
  assert.equal(h.api.drag.target.id,'custom-1');
  h.cells[1].rect.left=200;h.cells[2].rect.left=100;
  h.resize();h.frame();
  assert.equal(h.api.drag.target.id,'custom-2');
  assert.equal(h.api.drag.mode,'merge');
});
