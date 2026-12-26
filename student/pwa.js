'use strict';
window.DDUOffline={
 db(){return new Promise((resolve,reject)=>{const r=indexedDB.open('ddu-offline-materials-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('files',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});},
 async run(mode,op){const db=await this.db();try{return await new Promise((resolve,reject)=>{const tx=db.transaction('files',mode);const request=op(tx.objectStore('files'));let value;request.onsuccess=()=>value=request.result;request.onerror=()=>reject(request.error);tx.oncomplete=()=>resolve(value);tx.onabort=()=>reject(tx.error);});}finally{db.close();}},
 async save(data){if(!data.fileName||typeof data.base64!=='string'||data.base64.length>14000000)throw new Error('File cannot be saved offline.');const raw=atob(data.base64);const bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);if(bytes.length>10485760)throw new Error('File exceeds the 10 MiB limit.');const name=String(data.fileName).replace(/[\\/\x00-\x1f]/g,'_');const blob=new Blob([bytes]);const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(name+':'+bytes.length+':'+data.base64));const id=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');await this.run('readwrite',s=>s.put({id,name,blob,savedAt:Date.now()}));},
 list(){return this.run('readonly',s=>s.getAll());},
 remove(id){return this.run('readwrite',s=>s.delete(id));}
};
// Offline pages use DDUOffline without registering or presenting update controls.
(() => {
 const buttons=[...document.querySelectorAll('[data-pwa-update]')];
 if(!buttons.length||!('serviceWorker' in navigator))return;
 let registration=null,updateRequested=false;
 const show=visible=>buttons.forEach(b=>b.hidden=!visible);
 buttons.forEach(b=>b.addEventListener('click',()=>{
   if(!registration?.waiting)return;
   if(!confirm('Finish any active task first. Updating reloads the student portal. Continue?'))return;
   updateRequested=true;show(false);registration.waiting.postMessage('SKIP_WAITING');
 }));
 navigator.serviceWorker.addEventListener('controllerchange',()=>{if(updateRequested)location.reload();});
 navigator.serviceWorker.register('./service-worker.js',{scope:'./'}).then(reg=>{
   registration=reg;
   if(reg.waiting&&navigator.serviceWorker.controller)show(true);
   reg.addEventListener('updatefound',()=>{
     const worker=reg.installing;if(!worker)return;
     const check=()=>{if(worker.state==='installed'&&navigator.serviceWorker.controller)show(true);};
     worker.addEventListener('statechange',check);check();
   });
 }).catch(error=>console.warn('Student PWA could not be registered.',error));
})();
