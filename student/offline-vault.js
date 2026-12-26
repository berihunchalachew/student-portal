'use strict';
// Local, opt-in snapshot storage. Never stores a server credential or API response.
(() => {
  const scope = new URL('./', location.href).pathname;
  const storageKey = 'ddu.student.offline-vault.v1:' + scope;
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  const aad = encoder.encode('DDU student offline snapshot v1:' + scope);
  const iterations = 600000;
  const maxBytes = 1024 * 1024;
  const toBase64 = bytes => {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
    return btoa(binary);
  };
  const fromBase64 = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
  function supported() {
    try { return !!(window.isSecureContext && window.crypto?.subtle && window.localStorage); } catch (_) { return false; }
  }
  function raw() { return localStorage.getItem(storageKey); }
  function exists() { try { return !!raw(); } catch (_) { return false; } }
  function parseRecord(value) {
    if (!value || value.length > Math.ceil((maxBytes+16)/3)*4+1024) throw new Error('No usable offline copy was found.');
    const record=JSON.parse(value);
    if(record.v!==1||typeof record.salt!=='string'||typeof record.iv!=='string'||typeof record.ciphertext!=='string') throw new Error('Unsupported offline copy.');
    const salt=fromBase64(record.salt),iv=fromBase64(record.iv),ciphertext=fromBase64(record.ciphertext);
    if(salt.length!==16||iv.length!==12||ciphertext.length<16||ciphertext.length>maxBytes+16)throw new Error('Invalid offline copy.');
    return {salt,iv,ciphertext};
  }
  async function derive(passphrase,salt){
    const base=await crypto.subtle.importKey('raw',encoder.encode(passphrase),'PBKDF2',false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  }
  function validate(snapshot){
    if(!snapshot||snapshot.v!==1||!snapshot.identity||typeof snapshot.identity.id!=='string'||!snapshot.identity.id||typeof snapshot.identity.courseSheet!=='string'||!snapshot.identity.courseSheet||typeof snapshot.identity.courseLabel!=='string'||!snapshot.student||typeof snapshot.student.profile!=='object'||!snapshot.student.profile||Array.isArray(snapshot.student.profile)||!Array.isArray(snapshot.student.assessments)||!Number.isFinite(snapshot.resultAt)||!['results','materials','password'].includes(snapshot.page)||!(snapshot.materials===null||Array.isArray(snapshot.materials))||!(snapshot.materialsAt===null||Number.isFinite(snapshot.materialsAt)))throw new Error('The offline copy has an invalid format.');
    return snapshot;
  }
  async function seal(key,salt,snapshot){
    const bytes=encoder.encode(JSON.stringify(validate(snapshot)));
    if(bytes.length>maxBytes)throw new Error('The offline snapshot is too large. The previous copy was not changed.');
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},key,bytes);
    return JSON.stringify({v:1,salt:toBase64(salt),iv:toBase64(iv),ciphertext:toBase64(new Uint8Array(encrypted))});
  }
  async function create(passphrase,snapshot,valid=()=>true){
    if(!supported())throw new Error('Secure offline storage is not available in this browser.');
    if(typeof passphrase!=='string'||passphrase.length<12||passphrase.length>128||!passphrase.trim())throw new Error('Choose a separate, strong passphrase of at least 12 characters.');
    const expected=raw(),salt=crypto.getRandomValues(new Uint8Array(16)),key=await derive(passphrase,salt);
    const sealed=await seal(key,salt,snapshot);
    if(!valid()||raw()!==expected)throw new Error('The account or offline copy changed. Try again.');
    localStorage.setItem(storageKey,sealed);
    return {key,salt,record:sealed,queue:Promise.resolve(),active:true};
  }
  async function unlock(passphrase){
    if(!supported())throw new Error('Secure offline storage is not available in this browser.');
    if(typeof passphrase!=='string'||!passphrase||passphrase.length>128)throw new Error('Enter your offline passphrase.');
    const record=raw(),{salt,iv,ciphertext}=parseRecord(record),key=await derive(passphrase,salt);
    let snapshot;
    try {
      const decrypted=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad},key,ciphertext);
      snapshot=validate(JSON.parse(decoder.decode(decrypted)));
    }catch (_) {throw new Error('Incorrect offline passphrase or damaged offline copy.');}
    if(raw()!==record)throw new Error('The saved copy changed. Try again.');
    return {snapshot,handle:{key,salt,record,queue:Promise.resolve(),active:true}};
  }
  function save(handle,snapshot){
    if(!handle||!handle.active)return Promise.reject(new Error('Offline storage is locked.'));
    // Capture a detached copy immediately; serialize writes to avoid stale page races.
    const copy=JSON.parse(JSON.stringify(snapshot));
    const job=handle.queue.catch(()=>{}).then(async()=>{
      if(!handle.active||raw()!==handle.record)throw new Error('The offline copy changed in another tab. Unlock it again.');
      const sealed=await seal(handle.key,handle.salt,copy);
      if(!handle.active||raw()!==handle.record)throw new Error('The offline copy changed. Unlock it again.');
      localStorage.setItem(storageKey,sealed);handle.record=sealed;
    });
    handle.queue=job;
    return job;
  }
  function remove(){localStorage.removeItem(storageKey);}
  function isCurrent(handle){try{return !!handle?.active&&raw()===handle.record;}catch(_){return false;}}
  window.DDUVault={supported,exists,create,unlock,save,remove,isCurrent,storageKey};
})();
