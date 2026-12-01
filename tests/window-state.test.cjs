const {test}=require('node:test');
const assert=require('node:assert/strict');
const {expandWindow,createBackdropLoader}=require('../desktop/window-state.cjs');
function fakeWindow(){return {visible:true,bounds:null,protection:[],hide(){this.visible=false;},isDestroyed:()=>false,setContentProtection(v){this.protection.push(v);},setBounds(v){this.bounds=v;},setAlwaysOnTop(){},show(){this.visible=true;},focus(){}};}
const area={x:0,y:0,width:1000,height:700};
test('expansion resizes immediately without waiting for background capture',()=>{
  const win=fakeWindow();
  expandWindow(win,area,()=>new Promise(()=>{}));
  assert.deepEqual(win.bounds,area);assert.equal(win.visible,true);
});
test('delayed backdrop is published separately from window expansion',async()=>{
  const win=fakeWindow(),received=[];let finish,start;
  const begun=new Promise(resolve=>{start=resolve;});
  const loader=createBackdropLoader(win,()=>{start();return new Promise(resolve=>{finish=resolve;});},v=>received.push(v));
  expandWindow(win,area);const request=loader.load({id:1});
  assert.deepEqual(win.bounds,area);assert.deepEqual(received,[]);
  await begun;finish({image:'snapshot'});await request.done;
  assert.deepEqual(received,[{generation:request.generation,image:'snapshot'}]);
});
test('closing invalidates a pending backdrop without hiding the mascot',async()=>{
  const win=fakeWindow(),received=[];let finish,start;
  const begun=new Promise(resolve=>{start=resolve;});
  const loader=createBackdropLoader(win,()=>{start();return new Promise(resolve=>{finish=resolve;});},v=>received.push(v));
  const request=loader.load({id:1});await begun;loader.cancel();finish({image:'old'});await request.done;
  assert.deepEqual(received,[]);assert.equal(win.visible,true);assert.deepEqual(win.protection,[true,false]);
});
test('rapid reopen publishes only the newest display background and serializes protection',async()=>{
  const win=fakeWindow(),received=[];let finish,start;
  const begun=new Promise(resolve=>{start=resolve;});let calls=0;
  const loader=createBackdropLoader(win,display=>{if(++calls===1){start();return new Promise(resolve=>{finish=resolve;});}return {image:'new',display:display.id};},v=>received.push(v));
  const old=loader.load({id:1});await begun;loader.cancel();const fresh=loader.load({id:2});finish({image:'old'});
  await Promise.all([old.done,fresh.done]);
  assert.deepEqual(received,[{generation:fresh.generation,image:'new',display:2}]);assert.deepEqual(win.protection,[true,false,true,false]);
});
test('background failure releases protection and does not block the next opening',async()=>{
  const win=fakeWindow(),received=[];let count=0;
  const loader=createBackdropLoader(win,()=>{if(++count===1)throw Error('not available');return {image:'ok'};},v=>received.push(v));
  await loader.load({id:1}).done;const next=loader.load({id:1});await next.done;
  assert.equal(received.at(-1).image,'ok');assert.deepEqual(win.protection,[true,false,true,false]);
});
