function expandWindow(win,area){
  // The interaction path never waits for a decorative screen capture.
  win.setBounds(area);
  win.setAlwaysOnTop(true,'floating');
  win.show();
  win.focus();
}
function createBackdropLoader(win,capture,publish){
  let generation=0,queue=Promise.resolve();
  return {
    load(display){
      const request=++generation;
      queue=queue.catch(()=>{}).then(async()=>{
        if(request!==generation || win.isDestroyed())return;
        try{
          // Keep the mascot and overlay visible; only exclude them from capture.
          win.setContentProtection(true);
          // Yield a composition frame so the resize IPC and entrance can proceed.
          await new Promise(resolve=>setTimeout(resolve,16));
          if(request!==generation || win.isDestroyed())return;
          const image=await capture(display);
          if(request===generation && !win.isDestroyed() && image)publish({...image,generation:request});
        }finally{
          if(!win.isDestroyed())win.setContentProtection(false);
        }
      }).catch(()=>{});
      return {generation:request,done:queue};
    },
    cancel(){return ++generation;}
  };
}
module.exports={expandWindow,createBackdropLoader};
