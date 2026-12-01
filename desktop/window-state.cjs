async function expandWindow(win,area,capture){
  let backdrop=null;
  // Exclude the tiny entry from the capture without removing it from the desktop.
  // Never hide/show around capture: that makes the mascot visibly blink.
  try{
    win.setContentProtection(true);
    backdrop=await capture();
  }catch{
    // Losing a decorative background must never prevent opening the launcher.
  }finally{
    win.setContentProtection(false);
  }
  win.setBounds(area);
  win.setAlwaysOnTop(true,'floating');
  win.show();
  win.focus();
  return backdrop;
}
module.exports={expandWindow};
