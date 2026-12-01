function syncGroupTitle() {
  if(!currentGroup)return;
  groupName.value=currentGroup.name;
  resizeGroupTitle();
}
function resizeGroupTitle() {
  document.getElementById('groupTitleMirror').textContent=groupName.value || '新分组';
}
function animateGroupTitle() {
  animate(groupHeading,[{opacity:0,transform:'translateY(-5px)'},{opacity:1,transform:'translateY(0)'}],{duration:300});
}
function setupGroupTitle() {
  groupName.addEventListener('input',resizeGroupTitle);
  groupName.addEventListener('blur',()=>{
    if(!currentGroup)return;
    const next=groupName.value.trim() || currentGroup.name;
    const changed=next!==currentGroup.name;
    currentGroup.name=next;syncGroupTitle();
    if(changed)persistLayout();
  });
  groupName.addEventListener('keydown',event=>{
    if(event.isComposing || event.keyCode===229)return;
    if(event.key==='Enter') {event.preventDefault();event.stopPropagation();groupName.blur();}
    if(event.key==='Escape') {event.preventDefault();event.stopPropagation();syncGroupTitle();groupName.blur();}
  });
  document.getElementById('editGroupName').onclick=()=>{groupName.focus();groupName.select();};
}
