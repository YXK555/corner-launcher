const mascotChoices = {
  pig:{name:'瞌睡小猪',file:'pig-user-transparent.png'},
  rabbit:{name:'抱萝卜兔',file:'mascot-rabbit.png'},
  cat:{name:'团子猫',file:'mascot-cat.png'},
  bear:{name:'招手熊',file:'mascot-bear.png'},
  duck:{name:'散步鸭',file:'mascot-duck.png'},
  panda:{name:'竹叶熊猫',file:'mascot-panda.png'},
  fox:{name:'歪头狐狸',file:'mascot-fox.png'}
};
let settingsDesiredOpen = false;
let settingsMotionVersion = 0;
const modalMotions = new WeakMap();
const motionModals = new WeakSet();
function setModalOpen(panel,value) {
  const old=modalMotions.get(panel);
  if(old?.desired===value && old.promise)return old.promise;
  const wasOpen=panel.open;
  const previous=wasOpen ? {opacity:getComputedStyle(panel).opacity,transform:getComputedStyle(panel).transform} : null;
  old?.motion?.cancel();
  const state={desired:value,motion:null,promise:null};
  modalMotions.set(panel,state);
  if(!value && !wasOpen)return Promise.resolve(true);
  panel.classList.add('motion-modal');
  panel.classList.toggle('modal-closing',!value);
  panel.style.setProperty('--modal-motion-ms',(reduceMotion.matches ? 1 : (value ? 320 : 210)*100/settings.speed)+'ms');
  panel.inert=!value;
  if(value && !wasOpen)panel.showModal();
  const hidden={opacity:0,transform:'translateY(12px) scale(.96)'};
  const visible={opacity:1,transform:'translateY(0) scale(1)'};
  state.motion=animate(panel,[previous || hidden,value ? visible : hidden],{duration:value ? 320 : 210,fill:'both'});
  state.promise=state.motion.finished.catch(()=>{}).then(()=>{
    if(modalMotions.get(panel)!==state)return false;
    if(!value)panel.close();
    state.motion.cancel();state.motion=null;state.promise=null;
    panel.classList.remove('modal-closing');
    return true;
  });
  return state.promise;
}
function setupModalMotion(panel) {
  if(motionModals.has(panel))return;
  motionModals.add(panel);
  panel.addEventListener('cancel',event=>{event.preventDefault();setModalOpen(panel,false);});
  panel.addEventListener('keydown',event=>event.stopPropagation());
  panel.addEventListener('click',event=>{
    if(event.target!==panel)return;
    const box=panel.getBoundingClientRect();
    if(event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom)setModalOpen(panel,false);
  });
}
function playAddButton() {
  const button=document.getElementById('add');
  for(const motion of button.getAnimations())motion.cancel();
  animate(button,[{transform:'rotate(0) scale(.88)'},{transform:'rotate(90deg) scale(1.12)',offset:.65},{transform:'rotate(90deg) scale(1)'}],{duration:320});
}
async function setSettingsOpen(value) {
  settingsDesiredOpen = value;
  const version = ++settingsMotionVersion;
  const wasOpen = settingsDialog.open;
  const previous = wasOpen ? {opacity:getComputedStyle(settingsDialog).opacity,transform:getComputedStyle(settingsDialog).transform} : null;
  for(const animation of settingsDialog.getAnimations())animation.cancel();
  settingsButton.setAttribute('aria-expanded',String(value));
  if(!value && !wasOpen)return;
  if(value && !wasOpen){syncSettingsControls();positionSettingsPanel();settingsDialog.show();}
  settingsDialog.inert = !value;
  const hidden = {opacity:0,transform:'translateY(-8px) scale(.96)'};
  const visible = {opacity:1,transform:'translateY(0) scale(1)'};
  const motion = animate(settingsDialog,[previous || hidden,value ? visible : hidden],{duration:value ? 280 : 190,fill:'both'});
  await motion.finished.catch(()=>{});
  if(version !== settingsMotionVersion)return;
  if(!value)settingsDialog.close();
  motion.cancel();
}
function applyMascot() {
  const mascot=mascotChoices[settings.mascot];
  const img=trigger.querySelector('img');
  const src='assets/'+mascot.file;
  if(img.getAttribute('src')!==src){img.src=src;img.alt=mascot.name;}
  trigger.hidden=false;
  for(const button of settingsDialog.querySelectorAll('[data-mascot]')) {
    button.setAttribute('aria-pressed',String(button.dataset.mascot===settings.mascot));
  }
}
function setupMascots() {
  document.getElementById('mascotChoices').addEventListener('click',event=>{
    const button=event.target.closest('[data-mascot]');
    if(!button)return;
    settings.mascot=button.dataset.mascot;applyMascot();saveSettings();
    animate(button.querySelector('img'),[{transform:'scale(.86)'},{transform:'scale(1.08)',offset:.7},{transform:'scale(1)'}],{duration:260});
  });
}
