import type { Hono } from 'hono'
import type { WorkerEnvironment } from '../../app/environment'
import type { RequestServices } from '../../app/request-context'
import manifest from '../../../../seed.json' with { type: 'json' }
import { hiddenFieldLimits } from '../../shared/hiddenFields'
import { checkoutOrigin, hiddenNamePattern } from './messages'

/** Initialization carries host-supplied fields into the frame. The return channel carries layout, completion and checkout events. */
export function embeddingScript(install: string, host: string, slug: string, fieldNames: string[], collectorKey?: string) {
  const literal = (value: string | string[]) => JSON.stringify(value).replace(/</g, '\\u003c')
  return `(() => {
'use strict';
const install=${literal(install)}, host=${literal(host)}, slug=${literal(slug)}, collector=${literal(collectorKey ?? '')};
const script=document.currentScript;
if (!script || new URL(script.src).origin !== install || location.origin !== host) return;
let fieldNames=${literal(fieldNames)};
if(typeof script.pencilReceiveFields==='function') { script.pencilReceiveFields(fieldNames); return; }
const options=new Set(['forward','ga4','mode','trigger','delay','scroll','cap','label','target']);
const collectHidden=()=>{
 const hidden=Object.create(null);
 const retain=(name,value)=>{
  // An oversized value remains discarded without restoring a lower-priority attribution.
  if (typeof value==='string') hidden[name]=value.length<=${hiddenFieldLimits.textCharacters} ? value : '';
  else if (typeof value==='boolean' || (typeof value==='number' && Number.isFinite(value))) hidden[name]=value;
 };
 const params=new URLSearchParams(location.search);
 const names=(script.getAttribute('data-pencil-forward') || '').split(',').map(name=>name.trim());
 const forward=new Set([...new Set(names.filter(name=>${hiddenNamePattern}.test(name)))].slice(0,${manifest.limits.embed.forwardedParameters}));
 if(fieldNames.includes('ga_client_id') && script.getAttribute('data-pencil-ga4')==='cookie') {
  let cookie=''; try { cookie=document.cookie; } catch { /* attribution can be unavailable */ }
  const ga=cookie.split(';').map(part=>part.trim()).find(part=>part.startsWith('_ga='));
  const clientId=ga?.match(/^_ga=GA[0-9]+[.][0-9]+[.]([0-9]+[.][0-9]+)$/)?.[1];
  retain('ga_client_id',clientId);
 }
 for(const name of fieldNames) {
  if(!forward.has(name)) continue;
  retain(name,params.getAll(name).at(-1));
 }
 const commands=window.pencil;
 if(Array.isArray(commands)) {
  for(const command of commands) {
   if(!Array.isArray(command) || command[0]!=='hidden') continue;
   const values=command[1];
   if(!values || typeof values!=='object' || Array.isArray(values)) continue;
   for(const name of fieldNames) {
    if(Object.hasOwn(values,name)) retain(name,values[name]);
   }
  }
 }
 for(const name of fieldNames) {
  const attribute=options.has(name) ? 'data-pencil-fixed-'+name : 'data-pencil-'+name;
  retain(name,script.getAttribute(attribute));
 }
 return hidden;
};
const challenge=Array.from(crypto.getRandomValues(new Uint8Array(16)), n=>n.toString(16).padStart(2,'0')).join('');
const frame=document.createElement('iframe');
frame.title='Feedback form'; frame.setAttribute('sandbox','allow-scripts allow-forms allow-top-navigation-by-user-activation');
frame.referrerPolicy='origin'; frame.style.cssText='display:block;border:0;width:100%;height:700px';
frame.src=install+'/embed/'+encodeURIComponent(slug)+(collector?'?collector='+encodeURIComponent(collector):'')+'#pencil-embed='+challenge+'&pencil-init=1';
let completed=false, loaded=false;
let hidden;
const checkoutSessions=new Set();
const validCheckout=(value)=>{try{const url=new URL(value);return typeof value==='string' && url.origin==='${checkoutOrigin}' && !url.username && !url.password;}catch{return false;}};
const receive=(event)=>{
 if(event.source!==frame.contentWindow || event.origin!=='null') return;
 const data=event.data;
 if(!data || typeof data!=='object' || Array.isArray(data) || data.challenge!==challenge) return;
 const keys=Object.keys(data);
 if(data.type==='pencil:height' && keys.length===3 && Number.isInteger(data.height) && data.height>0 && data.height<=100000 && loaded) { frame.style.height=data.height+'px'; frame.dispatchEvent(new CustomEvent('pencil:height',{detail:{height:data.height},bubbles:true})); }
 else if(data.type==='pencil:loaded' && keys.length===2) {
  // Snapshot once so a duplicate loaded event cannot change the response's attribution.
  hidden ??= collectHidden();
  frame.contentWindow.postMessage({type:'pencil:init',challenge,hidden},'*');
  if(!loaded) { loaded=true; frame.dispatchEvent(new CustomEvent('pencil:loaded',{bubbles:true})); }
 }
 else if(data.type==='pencil:completed' && keys.length===2 && loaded && !completed) { completed=true; frame.dispatchEvent(new CustomEvent('pencil:completed',{bubbles:true})); }
 else if(data.type==='pencil:checkout' && keys.length===4 && loaded && validCheckout(data.url) && typeof data.sessionId==='string' && /^[A-Za-z0-9_-]{1,255}$/.test(data.sessionId) && !checkoutSessions.has(data.sessionId)) { checkoutSessions.add(data.sessionId); frame.dispatchEvent(new CustomEvent('pencil:checkout',{detail:{url:data.url,sessionId:data.sessionId},bubbles:true})); location.assign(data.url); }
};
addEventListener('message',receive);
const mode=script.getAttribute('data-pencil-mode') || 'inline';
if (!['inline','full-page','popup','popover','slider','side-tab'].includes(mode)) return;
if (mode==='inline') script.insertAdjacentElement('afterend',frame);
else {
 const shell=document.createElement('section');
 shell.setAttribute('role','dialog'); shell.setAttribute('aria-label','Feedback form'); shell.hidden=true;
 shell.style.cssText='position:fixed;z-index:2147483000;overflow:auto;background:white;color:#242424;box-shadow:0 8px 40px #0004;max-width:100vw;max-height:100dvh;';
 shell.style.cssText+=mode==='full-page'?'inset:0;':mode==='popup'?'inset:5vh max(12px,calc((100vw - 760px)/2));border-radius:16px;':mode==='popover'?'right:16px;bottom:76px;width:min(420px,calc(100vw - 32px));border-radius:16px;':mode==='slider'?'right:0;top:0;bottom:0;width:min(560px,100vw);':'right:0;top:8vh;bottom:8vh;width:min(480px,100vw);border-radius:16px 0 0 16px;';
 const close=document.createElement('button'); close.type='button';close.textContent='Close form';close.style.cssText='font:16px sans-serif;margin:12px;padding:8px 12px;';
 const launcher=document.createElement('button');launcher.type='button';launcher.textContent=script.getAttribute('data-pencil-label') || 'Open form';launcher.style.cssText='position:fixed;z-index:2147482999;right:16px;bottom:16px;font:16px sans-serif;padding:12px 18px;border:1px solid #555;border-radius:24px;background:white;color:#242424;';
 if (mode==='side-tab')launcher.style.cssText+='bottom:50%;right:0;border-radius:12px 0 0 12px;';
 const capText=script.getAttribute('data-pencil-cap') || '1', cap=Number(capText);
 const trigger=script.getAttribute('data-pencil-trigger') || 'click';
 if (!Number.isSafeInteger(cap)||cap<1||cap>100||!['click','delay','scroll','exit'].includes(trigger)) return;
 const key='pencil:opens:'+install+':'+slug+':'+mode;
 let opened=false, previousFocus, retry;
 const mount=()=>{
  // A host can stay open across a publication. Read the declarations again before mounting a popup.
  const lookup=document.createElement('script');
  lookup.async=true;
  lookup.src=script.src;
  lookup.referrerPolicy='origin';
  if(script.nonce) lookup.nonce=script.nonce;
  lookup.pencilReceiveFields=names=>{fieldNames=names;lookup.remove();shell.append(frame);};
  lookup.onerror=()=>{
   lookup.remove();
   const status=document.createElement('p');
   status.setAttribute('role','status');
   status.textContent='The form could not open.';
   retry=document.createElement('button');
   retry.type='button';
   retry.textContent='Retry opening form';
   retry.addEventListener('click',()=>{status.remove();retry.remove();retry=undefined;mount();close.focus();},{once:true});
   shell.append(status,retry);
  };
  shell.append(lookup);
 };
 const open=()=>{
  if(opened)return;
  let count;try{count=Number(localStorage.getItem(key)||'0');if(!Number.isSafeInteger(count)||count<0||count>=cap)return;localStorage.setItem(key,String(count+1));}catch{return;}
  opened=true;previousFocus=document.activeElement;shell.hidden=false;
  if(!close.isConnected) {shell.append(close);mount();}
  else if(frame.isConnected) shell.append(close,frame);
  close.focus();
 };
 const shut=()=>{shell.hidden=true;opened=false;previousFocus?.focus();};
 close.addEventListener('click',shut);
 shell.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();shut();}if(event.key==='Tab'){const last=retry || (frame.isConnected ? frame : close);if(event.shiftKey&&document.activeElement===close){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();close.focus();}}});
 document.body.append(shell,launcher); launcher.addEventListener('click',open);
 const selector=script.getAttribute('data-pencil-target');
 if(selector){let target;try{target=document.querySelector(selector);}catch{return;}target?.addEventListener('click',open);}
 if(trigger==='delay'){const delay=Number(script.getAttribute('data-pencil-delay')||'1000');if(Number.isFinite(delay)&&delay>=0&&delay<=3600000)setTimeout(open,delay);}
 if(trigger==='scroll'){const depth=Number(script.getAttribute('data-pencil-scroll')||'50');if(Number.isFinite(depth)&&depth>=0&&depth<=100){const scroll=()=>{const range=document.documentElement.scrollHeight-innerHeight;if(range>0&&scrollY/range*100>=depth){removeEventListener('scroll',scroll);open();}};addEventListener('scroll',scroll,{passive:true});scroll();}}
 if(trigger==='exit'){const exit=event=>{if(event.clientY<=0&&!event.relatedTarget){document.removeEventListener('mouseout',exit);open();}};document.addEventListener('mouseout',exit);}
}

const observer=new MutationObserver(()=>{ if(loaded && !frame.isConnected){removeEventListener('message',receive); observer.disconnect();} });
observer.observe(document.documentElement,{childList:true,subtree:true});
})();`
}

export function registerEmbeddingRoutes(app: Hono<WorkerEnvironment>, services: RequestServices) {
  app.get('/embed.js', async c => {
    const params = new URL(c.req.url).searchParams
    const slug = params.get('flow') ?? ''
    const collector=params.get('collector') ?? undefined
    if (params.size !== (collector===undefined?1:2) || (collector!==undefined && !/^[a-f0-9]{32}$/.test(collector)) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 120) return c.json({ error: 'VALIDATION_ERROR', message: 'Choose a published flow.' }, 400)
    const { flows, workspace } = services(c)
    let host: string | undefined
    try { host = new URL(c.req.header('Referer') ?? '').origin } catch { /* fail closed */ }
    const settings = host && await flows.getEmbedSettings(slug)
    const origins = settings ? (await workspace.getSettings(settings.workspaceId)).embedAllowedOrigins : []
    if (!host || !settings || !origins.includes(host)) return c.text('This host is not allowed to embed the flow.', 403, { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' })
    return c.body(embeddingScript(c.get('platform').configuration.appOrigin, host, slug, settings.fieldNames, collector), 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Vary': 'Referer' })
  })
}
