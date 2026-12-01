import { embedMessageHandlers } from './script'

export function surveySdk(install: string, host: string, workspace: string) {
  return `(() => {
'use strict';
const install=${JSON.stringify(install)}, host=${JSON.stringify(host)}, workspace=${JSON.stringify(workspace)};
if (location.origin !== host || window.PencilSurveys) return;
const storageKey='pencil:survey-visitor:'+install+':'+workspace;
let active, pending=Promise.resolve();

function show(path) {
  const url=new URL(path,install);
  if (url.origin!==install || !url.pathname.startsWith('/embed/')) throw new Error('Invalid Pencil survey URL.');
  const previousFocus=document.activeElement;
  const challenge=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
  const dialog=document.createElement('dialog');
  dialog.setAttribute('aria-label','Pencil survey');
  dialog.style.cssText='position:fixed;top:auto;bottom:12px;width:min(480px,calc(100% - 24px));max-width:100%;max-height:calc(100dvh - 24px);padding:0;border:1px solid #bcb8b3;border-radius:14px;background:white;color:#242424;box-shadow:0 8px 40px #0004;box-sizing:border-box;overflow:auto;';
  const close=document.createElement('button');
  close.type='button';
  close.textContent='Close survey';
  close.autofocus=true;
  close.style.cssText='margin:8px;padding:8px 12px;font:16px sans-serif;color:inherit;background:white;';
  const frame=document.createElement('iframe');
  frame.title='Feedback survey';
  frame.referrerPolicy='origin';
  frame.setAttribute('sandbox','allow-scripts allow-forms allow-top-navigation-by-user-activation');
  frame.style.cssText='display:block;width:100%;height:550px;border:0';
  url.hash='pencil-embed='+challenge;
  frame.src=url.href;
  ${embedMessageHandlers}
  close.addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{
    removeEventListener('message',receive);
    dialog.remove();
    active=undefined;
    previousFocus?.focus();
  },{once:true});
  dialog.append(close,frame);
  document.body.append(dialog);
  dialog.showModal();
  active=dialog;
}

function browserVisitor() {
  let visitor=localStorage.getItem(storageKey);
  if (!visitor) {
    visitor=crypto.randomUUID();
    localStorage.setItem(storageKey,visitor);
  }
  return visitor;
}

async function trigger(event, options, path) {
  if (active) return false;
  const visitor=navigator.locks ? await navigator.locks.request(storageKey,browserVisitor) : browserVisitor();
  const response=await fetch(install+'/api/public/surveys/'+encodeURIComponent(workspace)+'/trigger',{
    method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({path,event,visitor,attributes:options.attributes,hidden:options.hidden,identity:options.identity})
  });
  if (response.status===204) return false;
  if (!response.ok) throw new Error('Pencil survey request failed ('+response.status+').');
  show((await response.json()).path);
  return true;
}
function enqueue(event,options={}) {
  const path=location.pathname;
  // Keep the host's trigger order even when calls arrive together.
  const result=pending.then(()=>trigger(event,options,path));
  pending=result.catch(()=>{});
  return result;
}
window.PencilSurveys=Object.freeze({
  page:options=>enqueue('',options),
  track:(event,options)=>enqueue(event,options)
});
window.dispatchEvent(new Event('pencil:surveys-ready'));
})();`
}
