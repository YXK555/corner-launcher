const test=require('node:test');
const assert=require('node:assert/strict');
const {History}=require('../desktop/renderer/data.js');

const icon=value=>'data:image/png;base64,'+Buffer.from(value).toString('base64');
function layout(count=2,bytes=32) {
  const customApps=Array.from({length:count},(_,i)=>({id:`custom-${i}`,name:`App ${i}`,kind:'file',target:`C:\\Apps\\app-${i}.lnk`,resolvedTarget:`C:\\Apps\\app-${i}.exe`,icon:icon(String(i).padEnd(bytes,'x'))}));
  return {version:1,items:customApps.map(app=>({id:app.id,type:'app'})),customApps,aliases:{}};
}
function retainedStringCharacters(value,seen=new Set(),strings=new Set()) {
  if(typeof value==='string'){strings.add(value);return;}
  if(!value || typeof value!=='object' || seen.has(value))return;
  seen.add(value);
  for(const entry of Object.values(value))retainedStringCharacters(entry,seen,strings);
  return [...strings].reduce((total,entry)=>total+entry.length,0);
}

test('50 layout edits retain icon data once instead of embedding it in every record',()=>{
  const value=layout(20,8192),history=new History(value);
  for(let i=0;i<50;i++){
    value.items.push(value.items.shift());value.aliases['custom-0']=String(i);
    assert.equal(history.commit(value),true);
  }
  assert.equal(history.past.length,50);
  assert.ok(retainedStringCharacters(history)<JSON.stringify(value).length*3,'retained strings must not grow by a full icon set per edit');
  const final=structuredClone(value);
  for(let i=0;i<50;i++)assert.ok(history.undo());
  assert.equal(history.undo(),null);
  for(let i=0;i<50;i++)assert.ok(history.redo());
  assert.equal(history.redo(),null);
  assert.deepEqual(JSON.parse(history.current),final);
});

test('undo and redo restore app removal, renamed groups, aliases and repaired launch metadata',()=>{
  const original=layout(),history=new History(original),next=structuredClone(original);
  next.items=[{id:'group-work',type:'group',name:'Work',children:next.items}];
  next.customApps[0].target='D:\\Apps\\new.lnk';next.customApps[0].arguments='--profile work';next.aliases['custom-0']='work';
  history.commit(next);
  const removed=structuredClone(next);removed.items=[];removed.customApps=[];removed.aliases={};history.commit(removed);
  assert.deepEqual(history.undo(),next);
  assert.deepEqual(history.undo(),original);
  assert.deepEqual(history.redo(),next);
  assert.deepEqual(history.redo(),removed);
});

test('icon-only changes are recorded and old icon versions remain available for undo',()=>{
  const value=layout(),original=structuredClone(value),history=new History(value);
  value.customApps[0].icon=icon('replacement');
  assert.equal(history.commit(value),true);
  assert.equal(history.commit(structuredClone(value)),false);
  assert.deepEqual(history.undo(),original);
  assert.deepEqual(history.redo(),value);
});

test('snapshots remain isolated from caller edits and returned state mutations',()=>{
  const value=layout(),original=structuredClone(value),history=new History(value);
  value.items.reverse();value.customApps[0].name='Renamed';history.commit(value);
  const next=structuredClone(value);
  value.customApps[0].name='Uncommitted';value.customApps[0].icon=icon('uncommitted');
  const restored=history.undo();assert.deepEqual(restored,original);
  restored.customApps[0].name='Mutated return';restored.items.length=0;
  assert.deepEqual(history.redo(),next);
  assert.deepEqual(history.undo(),original);
});

test('current JSON updates preserve existing history and do not add an undo step',()=>{
  const value=layout(),history=new History(value);value.aliases['custom-0']='recorded';history.commit(value);
  const recorded=JSON.parse(history.current);recorded.customApps[0].icon=icon('refreshed');
  history.current=JSON.stringify(recorded);
  assert.equal(history.past.length,1);
  assert.deepEqual(JSON.parse(history.current),recorded);
  assert.equal(history.commit(recorded),false);
  history.undo();assert.deepEqual(history.redo(),recorded);
});

test('history bounds and a new branch release unreachable icon versions',()=>{
  const value=layout(1,16384),history=new History(value,2),initialIcon=value.customApps[0].icon;
  for(let i=0;i<4;i++){value.customApps[0].icon=icon(String(i).padEnd(16384,'y'));history.commit(value);}
  assert.equal(history.past.length,2);
  const strings=new Set();retainedStringCharacters(history,new Set(),strings);
  assert.ok(![...strings].some(entry=>entry.includes(initialIcon)),'evicted icon must not be retained');
  const abandoned=value.customApps[0].icon;
  const restored=history.undo();restored.customApps[0].name='New branch';history.commit(restored);
  assert.equal(history.redo(),null);
  strings.clear();retainedStringCharacters(history,new Set(),strings);
  assert.ok(![...strings].some(entry=>entry.includes(abandoned)),'discarded redo icon must not be retained');
});

test('missing icons and initially empty app lists round-trip without extra properties',()=>{
  const value=layout();delete value.customApps[0].icon;
  const empty={version:1,items:[],customApps:[],aliases:{}},history=new History(empty);
  history.commit(value);assert.deepEqual(history.undo(),empty);assert.deepEqual(history.redo(),value);
  assert.equal(Object.hasOwn(JSON.parse(history.current).customApps[0],'icon'),false);
});
