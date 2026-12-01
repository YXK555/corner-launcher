const {test}=require('node:test');
const assert=require('node:assert/strict');
const {expandWindow}=require('../desktop/window-state.cjs');
test('keeps the corner visible while backdrop capture is pending',async()=>{
  let visible=true,release;const protection=[];
  const win={hide(){visible=false;},setContentProtection:value=>protection.push(value),setBounds(){},setAlwaysOnTop(){},show(){visible=true;},focus(){}};
  const pending=expandWindow(win,{x:0,y:0,width:1000,height:700},()=>new Promise(resolve=>{release=resolve;}));
  assert.equal(visible,true);release({image:'snapshot'});
  assert.deepEqual(await pending,{image:'snapshot'});assert.equal(visible,true);assert.deepEqual(protection,[true,false]);
});
test('a failed capture still opens the launcher and restores capture permission',async()=>{
  let bounds,visible=false;const protection=[];
  const win={setContentProtection:v=>protection.push(v),setBounds:v=>{bounds=v;},setAlwaysOnTop(){},show(){visible=true;},focus(){}};
  const area={x:0,y:0,width:800,height:600};
  assert.equal(await expandWindow(win,area,async()=>{throw Error('capture unavailable');}),null);
  assert.equal(visible,true);assert.deepEqual(bounds,area);assert.deepEqual(protection,[true,false]);
});
