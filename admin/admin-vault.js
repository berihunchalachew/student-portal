'use strict';
// One encrypted workspace per admin portal. IndexedDB holds ciphertext, never session credentials.
(() => {
  const path=new URL('./',location.href).pathname;
  const dbName='ddu-admin-review-v1:'+path;
  const aad=new TextEncoder().encode('DDU admin offline review v1:'+path);
  const max=32*1024*1024;
  const iterations=600000;
  let dbPromise=null;
  const supported=()=>!!(window.isSecureContext&&window.crypto?.subtle&&window.indexedDB);
  function database(){
    if(!supported())return Promise.reject(new Error('Secure offline storage is unavailable.'));
    if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{
      const request=indexedDB.open(dbName,1);
      request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('vault'))request.result.createObjectStore('vault');};
      request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>{db.close();dbPromise=null;};resolve(db);};
      request.onerror=()=>{dbPromise=null;reject(request.error||new Error('Could not open offline storage.'));};
      request.onblocked=()=>{dbPromise=null;reject(new Error('Close the other portal tabs and try again.'));};
    });
    return dbPromise;
  }
  async function read(){
    const db=await database();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('vault','readonly'),req=tx.objectStore('vault').get('workspace');
      let result=null;req.onsuccess=()=>{result=req.result||null;};
      tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(tx.error||new Error('Offline storage read failed.'));
    });
  }
  // Compare and swap in a single IndexedDB transaction; two tabs cannot silently overwrite each other.
  async function compareWrite(expected,record){
    const db=await database();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('vault','readwrite'),store=tx.objectStore('vault'),req=store.get('workspace');
      let conflict=false;
      req.onsuccess=()=>{
        if((req.result?.revision??null)!==expected){conflict=true;tx.abort();return;}
        if(record)store.put(record,'workspace');else store.delete('workspace');
      };
      tx.oncomplete=()=>resolve();
      tx.onabort=()=>reject(new Error(conflict?'The offline workspace changed in another tab. Lock and unlock it again.':(tx.error?.message||'Offline storage write failed.')));
    });
  }
  function validate(snapshot){
    if(!snapshot||snapshot.v!==1||typeof snapshot.owner!=='string'||!snapshot.owner||typeof snapshot.endpoint!=='string'||!Array.isArray(snapshot.requests)||!Array.isArray(snapshot.photos)||!Array.isArray(snapshot.queue)||!Number.isFinite(snapshot.savedAt))throw new Error('Invalid offline workspace.');
    return snapshot;
  }
  async function derive(passphrase,salt){
    const base=await crypto.subtle.importKey('raw',new TextEncoder().encode(passphrase),'PBKDF2',false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  }
  async function seal(key,salt,snapshot){
    const bytes=new TextEncoder().encode(JSON.stringify(validate(snapshot)));
    if(bytes.length>max)throw new Error('Offline workspace storage limit reached. Remove unneeded offline ID cards before preparing more.');
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},key,bytes);
    const revision=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
    return {v:1,revision,salt,iv,ciphertext};
  }
  async function exists(){return !!(await read());}
  async function create(passphrase,snapshot,valid=()=>true){
    if(typeof passphrase!=='string'||passphrase.length<12||passphrase.length>128||!passphrase.trim())throw new Error('Choose a distinct strong passphrase (at least 12 characters).');
    const old=await read();
    // Never replace another offline workspace silently. It must be deleted explicitly first.
    if(old)throw new Error('An offline workspace already exists. Unlock it or explicitly delete it first.');
    const salt=crypto.getRandomValues(new Uint8Array(16)),key=await derive(passphrase,salt),record=await seal(key,salt,snapshot);
    if(!valid())throw new Error('The administrator session changed. Try again.');
    await compareWrite(null,record);
    return {key,salt,revision:record.revision,active:true};
  }
  async function unlock(passphrase){
    const record=await read();
    if(!record||record.v!==1||record.salt?.byteLength!==16||record.iv?.byteLength!==12||record.ciphertext?.byteLength>max+16||record.ciphertext?.byteLength<16)throw new Error('No usable offline workspace was found.');
    if(typeof passphrase!=='string'||!passphrase||passphrase.length>128)throw new Error('Enter your offline passphrase.');
    const key=await derive(passphrase,record.salt);
    let snapshot;
    try{
      const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:record.iv,additionalData:aad},key,record.ciphertext);
      snapshot=validate(JSON.parse(new TextDecoder().decode(bytes)));
    }catch(_){throw new Error('Incorrect passphrase or damaged offline workspace.');}
    if((await read())?.revision!==record.revision)throw new Error('The offline workspace changed. Try again.');
    return {snapshot,handle:{key,salt:record.salt,revision:record.revision,active:true}};
  }
  async function save(handle,snapshot){
    if(!handle?.active)throw new Error('Offline workspace is locked.');
    const revision=handle.revision,record=await seal(handle.key,handle.salt,snapshot);
    if(!handle.active)throw new Error('Offline workspace is locked.');
    await compareWrite(revision,record);
    handle.revision=record.revision;
  }
  async function current(handle){return !!handle?.active&&(await read())?.revision===handle.revision;}
  async function remove(handle){
    // If unlocked, delete only the copy associated with that handle; otherwise delete the
    // current encrypted record after the user explicitly confirms destructive deletion.
    const record=await read();if(!record)return;
    if(handle&&record.revision!==handle.revision)throw new Error('The workspace changed in another tab. Unlock again first.');
    await compareWrite(record.revision,null);
  }
  window.DDUAdminVault={supported,exists,create,unlock,save,current,remove};
})();
