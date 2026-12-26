'use strict';
window.DDUOffline={
 db(){return new Promise((resolve,reject)=>{const r=indexedDB.open('ddu-offline-materials-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('files',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});},
 async run(mode,op){const db=await this.db();try{return await new Promise((resolve,reject)=>{const tx=db.transaction('files',mode);const request=op(tx.objectStore('files'));let value;request.onsuccess=()=>value=request.result;request.onerror=()=>reject(request.error);tx.oncomplete=()=>resolve(value);tx.onabort=()=>reject(tx.error);});}finally{db.close();}},
 async save(data){if(!data.fileName||typeof data.base64!=='string'||data.base64.length>14000000)throw new Error('File cannot be saved offline.');const raw=atob(data.base64);const bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);if(bytes.length>10485760)throw new Error('File exceeds the 10 MiB limit.');const name=String(data.fileName).replace(/[\\/\x00-\x1f]/g,'_');const blob=new Blob([bytes]);const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(name+':'+bytes.length+':'+data.base64));const id=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');await this.run('readwrite',s=>s.put({id,name,blob,savedAt:Date.now()}));},
 list(){return this.run('readonly',s=>s.getAll());},
 remove(id){return this.run('readwrite',s=>s.delete(id));}
};
if('serviceWorker' in navigator){window.addEventListener('load',()=>navigator.serviceWorker.register('./service-worker.js').then(reg=>{reg.addEventListener('updatefound',()=>{const w=reg.installing;if(w)w.addEventListener('statechange',()=>{if(w.state==='installed'&&navigator.serviceWorker.controller&&confirm('A portal update is ready. Reload now?'))w.postMessage('SKIP_WAITING');});});navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload());}).catch(()=>{}));}
let installPrompt=null;const installButton=document.getElementById('pwaInstall');
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;installButton.hidden=false;});
installButton?.addEventListener('click',async()=>{if(!installPrompt)return;await installPrompt.prompt();installPrompt=null;installButton.hidden=true;});
window.addEventListener('appinstalled',()=>{installButton.hidden=true;});
