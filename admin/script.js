// Verify this URL is the CURRENT production deployment before publishing.
// For staging, replace it with your separate test deployment's /exec URL.
const API_URL = "https://script.google.com/macros/s/AKfycbzb9jXloA1kFxAHJHIYbJ-fHt8aMxFmXVTQo9_EsTSgWe42-ydRHQDAVEtRMpRQOPFt2g/exec";
const $ = id => document.getElementById(id);
const categories=["Lecture notes","Slides","Assignment","Lab manual","Reference","Past examination","Other"];
async function api(action,data={}){
  if(navigator.onLine===false||adminLocalOnly)throw new Error("Connect and sign in online to use the server.");
  const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),120000);
  try{
    const response=await fetch(API_URL,{method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},body:JSON.stringify({action,...data}),signal:controller.signal,cache:"no-store"});
    if(!response.ok)throw new Error("Server request failed ("+response.status+").");
    let result;
    try{result=await response.json();}catch(e){throw new Error("Invalid server response. Check your Web App deployment.");}
    if(!result||typeof result!=="object")throw new Error("Invalid server response.");
    return result;
  }catch(e){if(e.name==="AbortError")throw new Error("Request timed out. Refresh before retrying an upload or review.");throw e;}
  finally{clearTimeout(timeout);}
}
function message(id,text,type="danger"){
  const box=$(id);if(!box)return;
  const alert=document.createElement("div");alert.className="alert alert-"+type;alert.textContent=String(text);box.replaceChildren(alert);
}
function clear(id){$(id)?.replaceChildren();}
function node(tag,cls,content){const e=document.createElement(tag);if(cls)e.className=cls;if(content!==undefined)e.textContent=String(content);return e;}
function button(text,cls,fn){const b=node("button","btn "+cls,text);b.type="button";b.addEventListener("click",fn);return b;}
function show(el,yes){el.classList.toggle("d-none",!yes);}
function loading(b,yes,label){if(yes){b.dataset.oldLabel=b.textContent;b.textContent=label;b.disabled=true;}else{b.textContent=b.dataset.oldLabel||b.textContent;b.disabled=false;delete b.dataset.oldLabel;}}
function assertSuccess(data){if(data.error)throw new Error(data.error);return data;}
function formatDate(value){const d=new Date(value);return Number.isFinite(d.getTime())?d.toLocaleDateString(undefined,{year:"numeric",month:"short",day:"numeric"}):"Date unavailable";}
function sizeLabel(n){n=Number(n)||0;return n>=1048576?(n/1048576).toFixed(1)+" MiB":Math.max(1,Math.ceil(n/1024))+" KiB";}
function fileExtension(name){return String(name||"").split(".").pop().slice(0,5).toUpperCase();}
function downloadFile(data){
  if(typeof data.base64!=="string"||data.base64.length>Math.ceil(10*1024*1024/3)*4||!data.fileName)throw new Error("Invalid download response.");
  const raw=atob(data.base64);if(raw.length>10*1024*1024)throw new Error("File exceeds download limit.");
  const bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  const url=URL.createObjectURL(new Blob([bytes],{type:"application/octet-stream"}));
  const a=document.createElement("a");a.href=url;a.download=String(data.fileName).replace(/[\\\/\x00-\x1f]/g,"_");document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}

let adminToken="",role="",selected=null,requests=[],photoVersion=0,requestVersion=0,photoReady=false,reviewBusy=false,requestsLoading=false;
let usersVersion=0,materialsVersion=0,coursesLoaded=false,materialsBusy=false,activePage="verification";
let courseLoadPromise=null;
// Local workspace unlock never grants an administrator server session.
const adminVault=window.DDUAdminVault;
let adminUser="",adminLocalOnly=false,offlineHandle=null,offlineState=null,offlineExists=false,offlineAvailable=false;
let stateTail=Promise.resolve(),lastListAt=0,photoSource=null,syncBusy=false,preparing=false,queueWriting=false,vaultBusy=false,vaultMode="",vaultEpoch=0,returningOffline=null,offlineError="",syncBlocked=false;
const online=()=>navigator.onLine!==false;
const isServerAdmin=()=>!!adminToken&&!adminLocalOnly&&["ADMIN","SUPER_ADMIN"].includes(role);
const canSend=()=>isServerAdmin()&&online();
const copy=value=>JSON.parse(JSON.stringify(value));
const str=value=>String(value??"");
const hasVersion=value=>typeof value==="number"&&Number.isFinite(value)||typeof value==="string"&&value.trim()!=="";
const sameRequest=(a,b)=>!!a&&!!b&&str(a.requestId)===str(b.requestId)&&hasVersion(a.rowVersion)&&hasVersion(b.rowVersion)&&str(a.rowVersion)===str(b.rowVersion)&&str(a.studentId)===str(b.studentId)&&str(a.courseSheet)===str(b.courseSheet);
const ownerMatches=s=>!!s&&s.owner===adminUser&&s.endpoint===API_URL;
const localStamp=timestamp=>timestamp?new Date(timestamp).toLocaleString():"Not prepared";
function cleanRequest(r){
  return {requestId:str(r.requestId),studentId:str(r.studentId),courseSheet:str(r.courseSheet),status:str(r.status).toUpperCase(),rowVersion:hasVersion(r.rowVersion)?r.rowVersion:null};
}
function cleanList(list){return list.filter(r=>r&&str(r.requestId)).map(cleanRequest);}
function photoFor(r,state=offlineState){return state?.photos.find(p=>sameRequest(p,r))||null;}
function queuedFor(r,state=offlineState){return state?.queue.find(q=>str(q.requestId)===str(r.requestId))||null;}
function countPhotos(){return offlineState?.photos.length||0;}
function queueCount(){return offlineState?.queue.length||0;}
function photoRecord(request,data){
  if(!["image/jpeg","image/png","image/webp"].includes(data.mimeType)||typeof data.base64!=="string"||!data.base64||data.base64.length>Math.ceil(4*1024*1024/3)*4||!hasVersion(request.rowVersion))throw new Error("This ID card cannot be stored offline (unsupported image, missing request version or over 4 MiB).");
  return {...cleanRequest(request),mimeType:data.mimeType,base64:data.base64};
}
async function decodePhoto(data){
  if(!["image/jpeg","image/png","image/webp"].includes(data.mimeType)||typeof data.base64!=="string"||!data.base64)throw new Error("Unsupported or missing ID-card image.");
  const src="data:"+data.mimeType+";base64,"+data.base64,decoded=new Image();decoded.src=src;await decoded.decode();return src;
}
async function refreshVaultPresence(){
  try{offlineAvailable=!!adminVault?.supported();offlineExists=offlineAvailable&&await adminVault.exists();}
  catch(e){offlineAvailable=false;offlineError=e.message;}
  syncOfflineUI();
}
function activeWorkspace(){return !!offlineHandle?.active&&!!offlineState&&(adminLocalOnly||ownerMatches(offlineState));}
function commitChange(mutator){
  const handle=offlineHandle;
  if(!activeWorkspace())return Promise.reject(new Error("Unlock offline review first."));
  const job=stateTail.catch(()=>{}).then(async()=>{
    if(handle!==offlineHandle||!activeWorkspace())throw new Error("The offline workspace was locked.");
    const next=copy(offlineState);mutator(next);await adminVault.save(handle,next);
    if(handle!==offlineHandle||!activeWorkspace())throw new Error("The offline workspace was locked.");
    offlineState=next;offlineExists=true;offlineError="";syncOfflineUI();
  });
  stateTail=job;return job;
}
function rememberRequests(list){
  if(!activeWorkspace()||adminLocalOnly)return Promise.resolve();
  return commitChange(s=>{
    s.requests=cleanList(list);s.savedAt=lastListAt||Date.now();
    // Remove obsolete ID cards, keeping only version-matched pending requests.
    s.photos=s.photos.filter(p=>s.requests.some(r=>r.status==="PENDING"&&sameRequest(r,p))&&!s.queue.some(q=>q.requestId===p.requestId));
  });
}
async function savePhotoForReview(r,data){
  if(!activeWorkspace()||adminLocalOnly||r.status!=="PENDING"||queuedFor(r)||photoFor(r))return;
  const record=photoRecord(r,data);
  await commitChange(s=>{
    if(!s.requests.some(x=>x.status==="PENDING"&&sameRequest(x,r))||s.queue.some(q=>q.requestId===r.requestId))return;
    s.photos=s.photos.filter(p=>p.requestId!==r.requestId);s.photos.push(record);
  });
}
function queueLabel(q){return q.state==="queued"?"Awaiting sync":q.state==="sending"?(syncBusy?"Submitting":"Check server"):q.state==="conflict"?"Conflict — review again":"Check server";}
function renderQueue(){
  const list=$("adminQueueList");list.replaceChildren();
  if(!activeWorkspace())return;
  if(!offlineState.queue.length){list.append(node("p","muted small","No queued decisions."));return;}
  for(const q of offlineState.queue){
    const row=node("div","admin-queue-item"),info=node("div","admin-queue-detail"),actions=node("div","admin-queue-actions");
    const title=node("strong","",q.decision==="APPROVE"?"Approve · "+q.studentId:"Reject · "+q.studentId);
    const status=node("span",["uncertain","conflict","sending"].includes(q.state)?"conflict-badge":"queued-badge",queueLabel(q));
    info.append(title,node("p","small muted",q.courseSheet+" · Request "+q.requestId+" · "+localStamp(q.createdAt)),status);
    if(q.detail)info.append(node("p","small muted",q.detail));
    if(q.notes)info.append(node("p","small","Notes: "+q.notes));
    if(["sending","uncertain"].includes(q.state)&&!syncBusy){
      const retry=button("Retry after checking","btn-sm btn-outline-primary",()=>retryQueued(q.requestId));
      retry.disabled=!canSend()||queueWriting;actions.append(retry);
    }
    const discard=button("Discard","btn-sm btn-outline-danger",()=>discardQueued(q.requestId));discard.disabled=syncBusy||queueWriting||reviewBusy;actions.append(discard);
    row.append(info,actions);list.append(row);
  }
}
function syncOfflineUI(){
  const inPortal=isServerAdmin()||adminLocalOnly,network=online(),active=activeWorkspace(),readOnly=adminLocalOnly||!network;
  show($("onlineAdminFields"),network);
  $("adminSigninTitle").textContent=network?"Administrator sign in":"Offline administrator access";
  $("adminSigninDescription").textContent=network?"Use your authorized portal credentials.":"Unlock a previously prepared verification workspace.";
  $("adminOfflineSignIn").hidden=!offlineAvailable||!offlineExists||inPortal;
  $("adminDeleteOfflineLogin").hidden=!offlineExists||inPortal;
  $("adminOfflineLoginNote").textContent=offlineExists?"Unlock the encrypted workspace with its device passphrase. Online sync still requires the original administrator account.":offlineAvailable?"Sign in online and enable offline review on a trusted device.":"Secure offline review storage is unavailable in this browser.";
  $("adminEnableOffline").hidden=!offlineAvailable||offlineExists||!canSend();
  $("adminEnableOffline").disabled=!lastListAt||requestsLoading||vaultBusy;
  $("adminResumeOffline").hidden=!offlineAvailable||!offlineExists||active||!isServerAdmin();
  $("adminPreparePhotos").hidden=!active||!canSend();
  $("adminPreparePhotos").disabled=preparing||syncBusy||reviewBusy||queueWriting||requestsLoading;
  $("adminSyncNow").hidden=!active||!offlineState.queue.some(q=>q.state==="queued")||!canSend();
  $("adminSyncNow").disabled=syncBusy||preparing||reviewBusy||queueWriting;
  $("adminGoOnline").hidden=!(adminLocalOnly||syncBlocked)||!network;
  $("adminGoOnline").disabled=queueWriting||reviewBusy||vaultBusy;
  $("adminClearPhotos").hidden=!active||!countPhotos();
  $("adminClearPhotos").disabled=preparing||syncBusy||queueWriting||reviewBusy;
  $("adminDeleteOffline").hidden=!offlineExists||!inPortal;
  $("adminDeleteOffline").disabled=preparing||syncBusy||queueWriting||reviewBusy;
  $("adminOfflineSummary").textContent=offlineError?"Offline workspace: "+offlineError:active?(localStamp(offlineState.savedAt)+" · "+countPhotos()+" prepared ID card(s) · "+queueCount()+" queued / unresolved decision(s)"):offlineExists?"Offline workspace is locked. Unlock it with your device passphrase to keep reviewing or sync its queue.":"Enable offline review, then prepare the ID cards before losing connectivity.";
  $("adminOfflineBanner").hidden=!inPortal||!readOnly;
  $("adminOfflineBanner").textContent=adminLocalOnly?"Local review workspace only. Saved decisions are not approved or rejected on the server until you sign in online and sync.":"Offline. Only prepared and viewed ID cards can be reviewed; decisions remain queued until synchronized.";
  $("logout").textContent=adminLocalOnly?"Lock offline workspace":"Sign out";
  document.querySelectorAll(".nav-link").forEach(b=>{if(b.dataset.page==="materials")show(b,!readOnly);if(b.dataset.page==="accounts")show(b,!readOnly&&role==="SUPER_ADMIN");});
  $("refresh").disabled=readOnly||reviewBusy||requestsLoading||syncBusy||preparing||queueWriting;
  $("approve").textContent=readOnly?"Queue approval":"Approve";
  $("reject").textContent=readOnly?"Queue rejection":"Reject";
  reviewButtons();renderQueue();
}
function openVaultDialog(mode){
  if(vaultBusy||!offlineAvailable)return;
  if(mode==="create"&&(!canSend()||!lastListAt||offlineExists))return;
  if(mode==="resume"&&(!isServerAdmin()||!offlineExists))return;
  if(mode==="open"&&(isServerAdmin()||adminLocalOnly||!offlineExists||$("loginBtn").disabled)){if($("loginBtn").disabled)message("loginMsg","Wait for online sign-in to finish before unlocking offline review.","warning");return;}
  vaultMode=mode;++vaultEpoch;clear("adminVaultAlert");
  $("adminVaultPass").value="";$("adminVaultConfirm").value="";
  const creating=mode==="create";
  $("adminVaultTitle").textContent=creating?"Enable offline review":mode==="resume"?"Unlock offline queue":"Unlock offline workspace";
  $("adminVaultDescription").textContent=creating?"Choose a strong separate passphrase (at least 12 characters). Request details, prepared ID cards and queued decisions are encrypted locally. Use only a trusted device.":mode==="resume"?"Enter the passphrase to unlock this administrator's existing offline queue.":"Unlock the encrypted verification workspace. This does not sign you in to the server.";
  $("adminVaultConfirmField").hidden=!creating;$("adminVaultConfirm").required=creating;$("adminVaultPass").minLength=creating?12:1;
  $("adminVaultSubmit").textContent=creating?"Enable offline review":"Unlock";
  if(typeof $("adminVaultDialog").showModal!=="function"){message(inPortalMessage(),"Secure offline dialog not supported.","warning");return;}
  $("adminVaultDialog").showModal();$("adminVaultPass").focus();
}
function inPortalMessage(){return isServerAdmin()||adminLocalOnly?"msg":"loginMsg";}
function closeVaultDialog(force=false){
  if(vaultBusy&&!force)return;
  ++vaultEpoch;vaultMode="";$("adminVaultPass").value="";$("adminVaultConfirm").value="";clear("adminVaultAlert");
  if($("adminVaultDialog").open)$("adminVaultDialog").close();
}
async function submitVault(e){
  e.preventDefault();if(vaultBusy||!vaultMode)return;
  const mode=vaultMode,epoch=vaultEpoch,token=adminToken,passphrase=$("adminVaultPass").value,confirmation=$("adminVaultConfirm").value;
  if(mode==="create"&&(passphrase.length<12||passphrase!==confirmation||!passphrase.trim()))return message("adminVaultAlert","Enter matching passphrases of at least 12 characters.");
  const valid=()=>epoch===vaultEpoch&&token===adminToken&&!adminLocalOnly&&(mode==="open"?!adminToken:isServerAdmin()&&(mode!=="create"||online()));
  vaultBusy=true;loading($("adminVaultSubmit"),true,mode==="create"?"Encrypting…":"Unlocking…");
  $("adminVaultPass").value="";$("adminVaultConfirm").value="";clear("adminVaultAlert");
  try{
    if(mode==="create"){
      const snapshot={v:1,owner:adminUser,endpoint:API_URL,savedAt:lastListAt,requests:cleanList(requests),photos:[],queue:[]};
      if(selected?.status==="PENDING"&&photoReady&&photoSource){try{snapshot.photos.push(photoRecord(selected,photoSource));}catch(_){}}
      const handle=await adminVault.create(passphrase,snapshot,valid);
      if(!valid())return;
      offlineHandle=handle;offlineState=snapshot;offlineExists=true;stateTail=Promise.resolve();offlineError="";
      message("adminQueueMsg","Offline review enabled. Prepare the pending ID cards you need.","success");
    }else{
      const result=await adminVault.unlock(passphrase);
      if(!valid())return;
      if(result.snapshot.endpoint!==API_URL)throw new Error("This workspace belongs to a different server deployment.");
      if(mode==="resume"&&!ownerMatches(result.snapshot))throw new Error("This offline workspace belongs to a different administrator. Sign in with the original account.");
      if(mode==="open")enterAdminOffline(result);
      else{
        offlineHandle=result.handle;offlineState=result.snapshot;offlineExists=true;stateTail=Promise.resolve();offlineError="";syncBlocked=false;
        if(lastListAt)await rememberRequests(requests);
        if(!online())requests=copy(offlineState.requests);
      }
    }
    closeVaultDialog(true);syncOfflineUI();renderRequests();
    if(canSend()&&activeWorkspace())syncQueue();
  }catch(err){if(epoch===vaultEpoch)message("adminVaultAlert",err.message||"Could not unlock offline review.");}
  finally{vaultBusy=false;loading($("adminVaultSubmit"),false);syncOfflineUI();}
}
function enterAdminOffline({snapshot,handle}){
  adminToken="";role="";adminUser="";adminLocalOnly=true;offlineHandle=handle;offlineState=snapshot;offlineExists=true;stateTail=Promise.resolve();returningOffline=null;offlineError="";
  requests=copy(snapshot.requests);lastListAt=snapshot.savedAt;++requestVersion;++photoVersion;
  $("username").value="";$("password").value="";$("adminName").textContent=snapshot.owner;$("adminAvatar").textContent=snapshot.owner.charAt(0).toUpperCase();$("adminRole").textContent="Offline review only";
  show($("login"),false);show($("dashboard"),true);show($("adminNav"),false);setNav("verification");resetReview(false);syncOfflineUI();renderRequests();
}
async function preparePhotos(){
  if(!activeWorkspace()||!canSend()||preparing||syncBusy||reviewBusy||requestsLoading)return;
  const pending=requests.filter(r=>r.status==="PENDING"&&hasVersion(r.rowVersion)&&!photoFor(r)&&!queuedFor(r)).slice(0,10);
  if(!pending.length)return message("adminQueueMsg","All available pending ID cards are already prepared, queued, or missing a version.","info");
  if(!confirm("Save up to "+pending.length+" pending ID-card photos encrypted on this private device?"))return;
  const token=adminToken,handle=offlineHandle;preparing=true;syncOfflineUI();renderRequests();let saved=0,failed=0;
  try{
    for(const r of pending){
      if(token!==adminToken||handle!==offlineHandle||!canSend())break;
      $("adminQueueMsg").textContent="Preparing ID cards "+(saved+failed+1)+" of "+pending.length+"…";
      try{
        const data=assertSuccess(await api("adminGetPhoto",{adminToken:token,requestId:r.requestId}));
        const record=photoRecord(r,data);await decodePhoto(record);
        if(token!==adminToken||handle!==offlineHandle||!canSend())break;
        await savePhotoForReview(r,record);saved++;
      }catch(err){failed++;offlineError=err.message;if(/storage limit|workspace changed|locked/i.test(err.message))break;}
    }
    if(token===adminToken&&handle===offlineHandle)message("adminQueueMsg",saved+" ID card(s) prepared"+(failed?"; "+failed+" failed.":"."),failed?"warning":"success");
  }finally{if(token===adminToken&&handle===offlineHandle){preparing=false;syncOfflineUI();renderRequests();}}
}
async function queueDecision(decision){
  if(!["APPROVE","REJECT"].includes(decision)||!activeWorkspace()||!selected||!photoReady||selected.status!=="PENDING"||!hasVersion(selected.rowVersion)||queuedFor(selected)||reviewBusy||syncBusy||preparing||queueWriting)return;
  const r=cleanRequest(selected),notes=$("notes").value.trim(),handle=offlineHandle;
  if(notes.length>2000)return message("msg","Review notes must be 2,000 characters or fewer.","warning");
  queueWriting=true;reviewBusy=true;syncOfflineUI();renderRequests();
  try{
    await commitChange(s=>{
      if(s.queue.some(q=>q.requestId===r.requestId))throw new Error("A decision is already queued for this request.");
      if(!s.requests.some(x=>x.status==="PENDING"&&sameRequest(x,r)))throw new Error("The request is not in the prepared list. Refresh online.");
      s.queue.push({...r,decision,notes,createdAt:Date.now(),state:"queued",detail:""});
      // The already-reviewed photo is no longer needed to submit this decision.
      s.photos=s.photos.filter(p=>p.requestId!==r.requestId);
    });
    if(handle!==offlineHandle)return;
    resetReview(false);renderRequests();message("msg",decision==="APPROVE"?"Approval queued. Not yet approved on the server.":"Rejection queued. Not yet rejected on the server.","info");
  }catch(err){if(handle===offlineHandle)message("msg",err.message,"warning");}
  finally{if(handle===offlineHandle){queueWriting=false;reviewBusy=false;syncOfflineUI();renderRequests();}}
  if(handle===offlineHandle&&canSend())syncQueue();
}
async function discardQueued(id){
  if(!activeWorkspace()||syncBusy||queueWriting||reviewBusy)return;
  const q=offlineState.queue.find(x=>x.requestId===id);if(!q)return;
  if(!confirm(q.state==="queued"?"Discard this unsynchronized decision?":"Discard this local decision record? This will not undo any server-side approval or rejection."))return;
  queueWriting=true;syncOfflineUI();
  try{await commitChange(s=>{s.queue=s.queue.filter(x=>x.requestId!==id);});message("adminQueueMsg","Local decision removed.","info");}
  catch(e){message("adminQueueMsg",e.message,"warning");}
  finally{queueWriting=false;syncOfflineUI();renderRequests();}
}
async function retryQueued(id){
  if(!activeWorkspace()||!canSend()||syncBusy||queueWriting)return;
  if(!confirm("Only retry after checking the current server request and confirming that the earlier attempt was not applied. The request will be version-checked again. Continue?"))return;
  queueWriting=true;syncOfflineUI();
  try{await commitChange(s=>{const q=s.queue.find(x=>x.requestId===id);if(q&&["sending","uncertain"].includes(q.state)){q.state="queued";q.detail="Retry requested after manual check.";}});syncBlocked=false;}
  catch(e){message("adminQueueMsg",e.message,"warning");}
  finally{queueWriting=false;syncOfflineUI();}
  syncQueue();
}
async function clearSavedPhotos(){
  if(!activeWorkspace()||syncBusy||preparing||queueWriting||reviewBusy)return;
  if(!confirm("Remove all prepared ID-card photos? Queued decisions will remain."))return;
  queueWriting=true;syncOfflineUI();
  try{await commitChange(s=>{s.photos=[];});resetReview();message("adminQueueMsg","Saved ID cards removed.","info");}
  catch(e){message("adminQueueMsg",e.message,"warning");}
  finally{queueWriting=false;syncOfflineUI();}
}
async function deleteWorkspace(){
  if(!offlineExists||vaultBusy||syncBusy||preparing||reviewBusy||queueWriting)return;
  // Locked workspaces may contain unsent decisions that cannot be counted before unlock.
  if(!confirm("Permanently delete the encrypted offline workspace, all prepared ID cards and all unsynchronized decisions? This will not undo decisions already applied to the server."))return;
  queueWriting=true;syncOfflineUI();
  try{
    await stateTail.catch(()=>{});await adminVault.remove(offlineHandle);
    if(offlineHandle)offlineHandle.active=false;offlineHandle=null;offlineState=null;offlineExists=false;offlineError="";returningOffline=null;
    if(adminLocalOnly)resetAdminLocal();else resetReview();
    message(inPortalMessage(),"Offline workspace deleted.","info");
  }catch(e){message(inPortalMessage(),e.message,"warning");}
  finally{queueWriting=false;syncOfflineUI();}
}
async function syncQueue(){
  if(!activeWorkspace()||!canSend()||!ownerMatches(offlineState)||syncBusy||preparing||reviewBusy||queueWriting||requestsLoading||!offlineState.queue.some(q=>q.state==="queued"))return;
  const token=adminToken,handle=offlineHandle,stillValid=()=>token===adminToken&&handle===offlineHandle&&activeWorkspace()&&canSend()&&ownerMatches(offlineState);
  syncBusy=true;syncBlocked=false;syncOfflineUI();renderRequests();let applied=0,conflicts=0;const warningTexts=[];
  try{
    await stateTail.catch(()=>{});
    if(!stillValid()||!await adminVault.current(handle))throw new Error("Offline workspace is no longer current. Lock and unlock it again.");
    for(const id of offlineState.queue.filter(q=>q.state==="queued").map(q=>q.requestId)){
      if(!stillValid())break;
      const q=offlineState.queue.find(x=>x.requestId===id&&x.state==="queued");if(!q)continue;
      // Never trust a stale local row. The server must still report the exact pending version.
      const live=assertSuccess(await api("adminListRequests",{adminToken:token}));
      if(!stillValid())break;
      if(!Array.isArray(live.requests))throw new Error("Server did not return a valid request list.");
      const current=live.requests.find(r=>str(r.requestId)===id);
      if(!current||str(current.status).toUpperCase()!=="PENDING"||!sameRequest(current,q)){
        await commitChange(s=>{const item=s.queue.find(x=>x.requestId===id);if(item){item.state="conflict";item.detail="Request is no longer pending at this exact version. Check the server record before discarding or reviewing again.";}});conflicts++;continue;
      }
      // Durably mark sending before POST. A crash or uncertain response must not blindly retry.
      await commitChange(s=>{const item=s.queue.find(x=>x.requestId===id&&x.state==="queued");if(!item)throw new Error("Queued decision changed.");item.state="sending";item.detail="Server confirmation pending.";});
      if(!stillValid())break;
      try{
        const data=assertSuccess(await api("adminReviewRequest",{adminToken:token,requestId:q.requestId,rowVersion:q.rowVersion,decision:q.decision,notes:q.notes}));
        if(!stillValid())break;
        const expected=q.decision==="APPROVE"?"APPROVED":"REJECTED";
        if(data.success===false||data.ok===false||(data.success!==true&&data.ok!==true&&str(data.status).toUpperCase()!==expected))throw new Error("Review response did not explicitly confirm success.");
        await commitChange(s=>{s.queue=s.queue.filter(x=>x.requestId!==id);s.requests=s.requests.filter(x=>x.requestId!==id);s.photos=s.photos.filter(x=>x.requestId!==id);});
        requests=requests.filter(x=>str(x.requestId)!==id);applied++;
        if(data.warning)warningTexts.push(str(data.warning));
      }catch(err){
        if(token===adminToken&&handle===offlineHandle){
          try{await commitChange(s=>{const item=s.queue.find(x=>x.requestId===id);if(item){item.state="uncertain";item.detail="Server confirmation unavailable. Check the request on the server before retrying.";}});}catch(_){}
          message("adminQueueMsg","A decision may have reached the server; check its status before retrying.","warning");
          if(/session|unauthor|forbidden|token|login/i.test(str(err.message)))syncBlocked=true;
        }
        break;
      }
    }
    if(token===adminToken&&handle===offlineHandle){
      const unresolved=offlineState.queue.filter(q=>q.state!=="queued").length;
      const text=applied+" confirmed decision(s) synced"+(conflicts?"; "+conflicts+" conflict(s)":"")+(unresolved?"; "+unresolved+" need checking":"")+". "+warningTexts.join(" ");
      message("adminQueueMsg",text,unresolved||warningTexts.length?"warning":"success");
    }
  }catch(err){
    if(token===adminToken&&handle===offlineHandle){
      if(/session|unauthor|forbidden|token|login/i.test(str(err.message)))syncBlocked=true;
      message("adminQueueMsg","Queue kept locally. "+err.message+" Sign in again if your session expired.","warning");
    }
  }finally{
    if(token===adminToken&&handle===offlineHandle){
      syncBusy=false;resetReview(false);syncOfflineUI();renderRequests();
      if(canSend()&&!syncBlocked)await loadRequests();
    }
  }
}
async function onAdminNetworkChange(){
  if(!online()){
    if((isServerAdmin()||adminLocalOnly)&&activePage!=="verification")setNav("verification");
    syncOfflineUI();renderRequests();return;
  }
  syncOfflineUI();
  if(isServerAdmin()){syncBlocked=false;if(activeWorkspace()&&offlineState.queue.some(q=>q.state==="queued"))syncQueue();else if(!reviewBusy&&!preparing)loadRequests();}
}
async function goOnline(){
  if(!(adminLocalOnly||syncBlocked)||!online()||queueWriting||reviewBusy||syncBusy)return;
  await stateTail.catch(()=>{});if(!(adminLocalOnly||syncBlocked)||!activeWorkspace())return;
  const previous={handle:offlineHandle,snapshot:offlineState};resetAdminLocal(true);returningOffline=previous;
  $("username").value=previous.snapshot.owner;message("loginMsg","Sign in with the original administrator account to synchronize the queued decisions.","info");
}
$("adminOfflineSignIn").addEventListener("click",()=>openVaultDialog("open"));
$("adminEnableOffline").addEventListener("click",()=>openVaultDialog("create"));
$("adminResumeOffline").addEventListener("click",()=>openVaultDialog("resume"));
$("adminVaultForm").addEventListener("submit",submitVault);
$("adminVaultClose").addEventListener("click",()=>closeVaultDialog());
$("adminVaultCancel").addEventListener("click",()=>closeVaultDialog());
$("adminVaultDialog").addEventListener("cancel",e=>{e.preventDefault();closeVaultDialog();});
$("adminPreparePhotos").addEventListener("click",preparePhotos);
$("adminSyncNow").addEventListener("click",()=>{syncBlocked=false;syncQueue();});
$("adminGoOnline").addEventListener("click",goOnline);
$("adminClearPhotos").addEventListener("click",clearSavedPhotos);
$("adminDeleteOffline").addEventListener("click",deleteWorkspace);
$("adminDeleteOfflineLogin").addEventListener("click",deleteWorkspace);
window.addEventListener("online",onAdminNetworkChange);window.addEventListener("offline",onAdminNetworkChange);
window.addEventListener("pageshow",e=>{if(e.persisted&&adminLocalOnly)resetAdminLocal();});
setInterval(()=>{if(!syncBlocked&&canSend()&&activeWorkspace()&&offlineState.queue.some(q=>q.state==="queued"))syncQueue();},30000);

const authorize=()=>({adminToken});
function setNav(page){
  if((adminLocalOnly||!online())&&page!=="verification")return;
  if(page==="accounts"&&role!=="SUPER_ADMIN")return;
  if(activePage==="verification"&&page!=="verification"&&!reviewBusy)resetReview();
  activePage=page;
  show($("verificationPage"),page==="verification");show($("materialsPage"),page==="materials");show($("superPanel"),page==="accounts"&&role==="SUPER_ADMIN");
  document.querySelectorAll(".nav-link").forEach(b=>{b.classList.toggle("active",b.dataset.page===page);if(b.dataset.page===page)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current");});
  if(page==="materials")openMaterials();if(page==="accounts")loadUsers();
}
document.querySelectorAll(".nav-link").forEach(b=>b.addEventListener("click",()=>setNav(b.dataset.page)));
async function handleLogin(){
  const username=$("username").value.trim(),password=$("password").value,b=$("loginBtn");
  if(!username||!password||b.disabled||adminLocalOnly||vaultBusy||$("adminVaultDialog").open||!online())return;
  loading(b,true,"Signing in…");clear("loginMsg");
  try{
    const data=assertSuccess(await api("adminLogin",{username,password}));
    if(!data.token||!["ADMIN","SUPER_ADMIN"].includes(data.role))throw new Error("Invalid login response.");
    adminToken=data.token;role=data.role;adminUser=str(data.username||username).trim();adminLocalOnly=false;syncBlocked=false;$("password").value="";
    const previous=returningOffline;returningOffline=null;
    if(previous){
      try{
        if(previous.snapshot.owner===adminUser&&previous.snapshot.endpoint===API_URL&&await adminVault.current(previous.handle)){
          offlineHandle=previous.handle;offlineState=previous.snapshot;offlineExists=true;stateTail=Promise.resolve();offlineError="";
        }else previous.handle.active=false;
      }catch(err){previous.handle.active=false;offlineError="Could not resume offline workspace: "+err.message;}
    }
    $("adminName").textContent=data.username||username;$("adminAvatar").textContent=(data.username||username).charAt(0).toUpperCase();
    $("adminRole").textContent=role==="SUPER_ADMIN"?"Super Administrator":"Administrator / Instructor";
    show($("login"),false);show($("dashboard"),true);show($("adminNav"),role==="SUPER_ADMIN");
    setNav("verification");syncOfflineUI();await loadRequests();if(canSend()&&activeWorkspace())syncQueue();
  }catch(e){message("loginMsg",e.message||"Unable to sign in.");}
  finally{loading(b,false);syncOfflineUI();}
}
function statusBadge(status){const val=String(status||"").toUpperCase();return node("span","badge "+({PENDING:"pending",APPROVED:"approved",REJECTED:"rejected",ACTIVE:"active",DISABLED:"disabled"}[val]||""),val||"Unknown");}
function requestPlaceholder(text){const tr=node("tr"),td=node("td","empty",text);td.colSpan=4;tr.append(td);$("requests").replaceChildren(tr);}
function renderRequests(){
  const search=$("requestSearch").value.trim().toLowerCase(),filter=$("requestStatus").value;
  const visible=requests.filter(r=>(!filter||r.status===filter)&&(!search||[r.studentId,r.courseSheet,r.requestId].some(v=>String(v||"").toLowerCase().includes(search))));
  $("countAll").textContent=requests.length;$("countPending").textContent=requests.filter(r=>r.status==="PENDING").length;$("countRejected").textContent=requests.filter(r=>r.status==="REJECTED").length;
  if(!visible.length){requestPlaceholder(requests.length?"No matching requests.":"No pending or rejected verification requests.");return;}
  const fragment=document.createDocumentFragment();
  visible.forEach(r=>{
    const tr=node("tr",selected?.requestId===r.requestId?"chosen":"");
    const a=node("td","",r.studentId??""),b=node("td","",r.courseSheet??""),c=node("td"),d=node("td");
    c.append(statusBadge(r.status));
    const queued=queuedFor(r);if(queued)c.append(node("span","queued-badge",(queued.decision==="APPROVE"?"Approval":"Rejection")+" · "+queueLabel(queued)));
    else if(photoFor(r))c.append(node("span","queued-badge","ID saved"));
    const review=button("Review","btn-sm btn-outline-primary",()=>selectRequest(r));review.disabled=reviewBusy||requestsLoading||syncBusy||preparing||queueWriting||((adminLocalOnly||!online())&&!photoFor(r)&&!(selected&&photoReady&&sameRequest(selected,r)));d.append(review);tr.append(a,b,c,d);fragment.append(tr);
  });
  $("requests").replaceChildren(fragment);
}
async function loadRequests(){
  if(adminLocalOnly||!online()){if(activeWorkspace()){requests=copy(offlineState.requests);renderRequests();}return;}
  if(!adminToken||reviewBusy||requestsLoading||syncBusy||preparing)return;
  const token=adminToken,version=++requestVersion,b=$("refresh");requestsLoading=true;resetReview(false);if(!b.disabled)loading(b,true,"Refreshing…");
  if(!requests.length)requestPlaceholder("Loading requests…");else renderRequests();
  try{
    const data=assertSuccess(await api("adminListRequests",{adminToken:token}));
    if(token!==adminToken||version!==requestVersion)return;
    if(!Array.isArray(data.requests))throw new Error("Invalid request list.");
    requests=data.requests;lastListAt=Date.now();
    if(activeWorkspace())try{await rememberRequests(requests);}catch(e){offlineError=e.message;message("adminQueueMsg",e.message,"warning");}
    if(token!==adminToken||version!==requestVersion)return;
    resetReview(false);renderRequests();
  }catch(e){if(token===adminToken&&version===requestVersion){message("msg",e.message);if(!requests.length)requestPlaceholder("Could not load requests. Select Refresh to try again.");}}
  finally{if(token===adminToken&&version===requestVersion){requestsLoading=false;loading(b,false);syncOfflineUI();if(requests.length)renderRequests();}}
}
function clearPhoto(){photoReady=false;photoSource=null;show($("photo"),false);$("photo").removeAttribute("src");show($("photoState"),true);}
function reviewButtons(){const can=!!selected&&photoReady&&selected.status==="PENDING"&&!reviewBusy&&!requestsLoading&&!syncBusy&&!preparing&&!queueWriting&&!queuedFor(selected)&&((canSend()&&!activeWorkspace())||(activeWorkspace()&&hasVersion(selected.rowVersion)));$("approve").disabled=!can;$("reject").disabled=!can;}
function resetReview(redraw=true){
  ++photoVersion;selected=null;clearPhoto();$("photoState").textContent="ID-card preview";$("selectedInfo").textContent="Select a request from the list.";$("notes").value="";reviewButtons();if(redraw&&requests.length)renderRequests();
}
async function selectRequest(r){
  if(reviewBusy||requestsLoading||syncBusy||preparing||queueWriting||(!adminToken&&!adminLocalOnly))return;
  const saved=photoFor(r);
  // Selecting the currently displayed photo while offline must not erase it.
  if((adminLocalOnly||!online())&&selected&&photoReady&&sameRequest(selected,r)&&!saved)return;
  const token=adminToken,handle=offlineHandle,version=++photoVersion;selected=r;clearPhoto();reviewButtons();$("notes").value="";clear("msg");
  const details=node("dl","detail-list");
  [["Student",r.studentId],["Course",r.courseSheet],["Status",r.status],["Request",r.requestId]].forEach(([key,val])=>{details.append(node("dt","",key),node("dd","",val??""));});
  $("selectedInfo").replaceChildren(details);$("photoState").textContent="Loading ID card…";renderRequests();
  try{
    let data;
    if(adminLocalOnly||!online()){
      if(!saved)throw new Error("This ID card was not prepared online. Connect to load it.");
      data=saved;
    }else data=assertSuccess(await api("adminGetPhoto",{adminToken:token,requestId:r.requestId}));
    if(token!==adminToken||version!==photoVersion)return;
    const src=await decodePhoto(data);
    if(token!==adminToken||version!==photoVersion)return;
    $("photo").src=src;show($("photo"),true);show($("photoState"),false);photoReady=true;photoSource={mimeType:data.mimeType,base64:data.base64};
    if(canSend()&&handle===offlineHandle&&activeWorkspace()&&r.status==="PENDING"){
      try{await savePhotoForReview(r,data);}catch(e){offlineError=e.message;message("adminQueueMsg","ID card not saved offline: "+e.message,"warning");}
    }
    if(token!==adminToken||version!==photoVersion)return;
    reviewButtons();syncOfflineUI();renderRequests();
  }catch(e){if(token===adminToken&&version===photoVersion){clearPhoto();$("photoState").textContent="Unable to load photo. Select the request again.";message("msg",e.message);reviewButtons();}}
}
async function reviewRequest(decision){
  if(activeWorkspace())return queueDecision(decision);
  if(!canSend())return message("msg","Enable and unlock offline review online before queuing decisions.","warning");
  if(!selected||!photoReady||selected.status!=="PENDING"||reviewBusy)return;
  const token=adminToken,r=selected;
  reviewBusy=true;reviewButtons();renderRequests();$("refresh").disabled=true;clear("msg");
  try{
    const data=assertSuccess(await api("adminReviewRequest",{adminToken:token,requestId:r.requestId,rowVersion:r.rowVersion,decision,notes:$("notes").value.trim()}));
    if(token!==adminToken)return;
    resetReview(false);
    // Remove stale pending item before refresh so it cannot be approved twice in the UI.
    requests=requests.filter(x=>x.requestId!==r.requestId);renderRequests();
    message("msg",data.warning||"Request updated successfully.",data.warning?"warning":"success");
    reviewBusy=false;$("refresh").disabled=false;await loadRequests();
  }catch(e){
    if(token===adminToken){message("msg",e.message+" If the decision may have been saved, refresh before retrying.");}
  }finally{if(token===adminToken){reviewBusy=false;reviewButtons();renderRequests();$("refresh").disabled=false;}}
}
async function loadUsers(){
  if(role!=="SUPER_ADMIN"||!canSend())return;
  const token=adminToken,version=++usersVersion,b=$("refreshUsers");if(!b.disabled)loading(b,true,"Loading…");
  $("users").replaceChildren(node("p","muted","Loading administrator accounts…"));
  try{
    const data=assertSuccess(await api("adminListUsers",{adminToken:token}));
    if(token!==adminToken||version!==usersVersion)return;
    const f=document.createDocumentFragment();
    for(const u of data.users||[]){
      const item=node("div","user-item"),info=node("div");
      info.append(node("div","material-title",u.username),node("div","material-meta",u.role==="SUPER_ADMIN"?"Super Administrator":"Administrator / instructor"),statusBadge(u.status));
      const b=button(u.status==="ACTIVE"?"Disable":"Enable",u.status==="ACTIVE"?"btn-sm btn-outline-danger":"btn-sm btn-outline-success",()=>changeUserStatus(u,b));
      item.append(info,b);f.append(item);
    }
    if(!f.childNodes.length)f.append(node("p","muted","No administrator accounts."));
    $("users").replaceChildren(f);
  }catch(e){if(token===adminToken&&version===usersVersion){message("msg",e.message);$("users").replaceChildren(node("p","muted","Could not load accounts."));}}
  finally{if(token===adminToken&&version===usersVersion)loading(b,false);}
}
async function changeUserStatus(u,b){
  if(b.disabled||role!=="SUPER_ADMIN"||!canSend())return;
  const status=u.status==="ACTIVE"?"DISABLED":"ACTIVE";
  if(!confirm((status==="DISABLED"?"Disable ":"Enable ")+u.username+"?"))return;
  const token=adminToken;loading(b,true,"Updating…");
  try{assertSuccess(await api("adminChangeUserStatus",{adminToken:token,adminId:u.adminId,status}));if(token!==adminToken)return;message("msg","Administrator account updated.","success");await loadUsers();}
  catch(e){if(token===adminToken)message("msg",e.message);}
  finally{loading(b,false);}
}
async function createAdmin(){
  const b=$("createAdmin"),username=$("newUser").value.trim(),password=$("newUserPw").value,newRole=$("newRole").value;
  if(b.disabled||role!=="SUPER_ADMIN"||!canSend())return;
  const token=adminToken;loading(b,true,"Creating…");
  try{
    assertSuccess(await api("adminCreateUser",{adminToken:token,username,password,role:newRole}));
    if(token!==adminToken)return;
    $("newUser").value="";$("newUserPw").value="";message("msg","Administrator account created.","success");await loadUsers();
  }catch(e){if(token===adminToken)message("msg",e.message);}
  finally{loading(b,false);}
}
function fillCategories(select,selectedValue){
  select.replaceChildren(...categories.map(c=>{const o=node("option","",c);o.value=c;o.selected=c===selectedValue;return o;}));
}
fillCategories($("materialCategory"),categories[0]);
async function loadMaterialCourses(force=false){
  if(!canSend())return false;
  if(coursesLoaded&&!force)return true;
  if(courseLoadPromise)return courseLoadPromise;
  const token=adminToken;
  courseLoadPromise=(async()=>{
    const old=$("materialCourse").value;
    try{
      const data=assertSuccess(await api("getCourses"));if(token!==adminToken)return false;
      const first=node("option","","Select active course");first.value="";
      const options=(data.courses||[]).map(c=>{const o=node("option","",c.name||c.sheet);o.value=c.sheet;return o;});
      $("materialCourse").replaceChildren(first,...options);
      if(options.some(o=>o.value===old))$("materialCourse").value=old;
      coursesLoaded=true;return true;
    }catch(e){if(token===adminToken)message("materialsMsg",e.message);return false;}
    finally{if(token===adminToken)courseLoadPromise=null;}
  })();
  return courseLoadPromise;
}
async function openMaterials(){if(await loadMaterialCourses())await loadMaterials();}
function materialEmpty(text){$("adminMaterials").replaceChildren(node("p","muted small",text));}
async function loadMaterials(){
  if(!canSend())return;
  const token=adminToken,course=$("materialCourse").value,v=++materialsVersion;
  if(!course){$("materialsSub").textContent="Select a course to view its uploaded files.";materialEmpty("No course selected.");return;}
  materialEmpty("Loading course materials…");$("materialsSub").textContent=course;
  try{
    const data=assertSuccess(await api("adminListMaterials",{adminToken:token,courseSheet:course}));
    if(token!==adminToken||v!==materialsVersion||course!==$("materialCourse").value)return;
    const records=data.materials||[];$("materialsSub").textContent=records.length+" file"+(records.length===1?"":"s")+" · "+course;
    if(!records.length){materialEmpty("No materials uploaded for this course yet.");return;}
    const f=document.createDocumentFragment();
    records.forEach(m=>{
      const item=node("article","material-item"),head=node("div","item-header"),info=node("div");
      info.append(node("div","material-title",m.title),node("div","material-meta",m.fileName+" · "+sizeLabel(m.sizeBytes)),node("div","material-meta",formatDate(m.uploadedAt)));
      head.append(info,node("span","badge "+(m.isActive?"active":"hidden-state"),m.isActive?"Published":"Hidden"));
      const edits=node("div","edit-fields");
      const l1=node("label","","Title"),title=node("input");title.value=m.title;title.maxLength=150;l1.append(title);
      const l2=node("label","","Category"),cat=node("select");fillCategories(cat,m.category);l2.append(cat);edits.append(l1,l2);
      const actions=node("div","item-actions");
      const save=button("Save changes","btn-sm btn-outline-primary",()=>updateMaterial(m,title,cat,m.isActive,item,save));
      const publish=button(m.isActive?"Hide":"Publish",m.isActive?"btn-sm btn-outline-danger":"btn-sm btn-outline-success",()=>updateMaterial(m,title,cat,!m.isActive,item,publish));
      const download=button("Download","btn-sm btn-outline-secondary",()=>adminDownload(m,download));
      actions.append(save,publish,download);item.append(head,edits,actions);f.append(item);
    });
    $("adminMaterials").replaceChildren(f);
  }catch(e){if(token===adminToken&&v===materialsVersion){message("materialsMsg",e.message);materialEmpty("Could not load materials. Refresh to try again.");}}
}
async function refreshMaterials(){if(materialsBusy)return;clear("materialsMsg");const b=$("refreshMaterials");loading(b,true,"Refreshing…");try{if(await loadMaterialCourses(true))await loadMaterials();}finally{loading(b,false);}}
function readFile(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(new Error("Could not read file."));reader.onload=()=>resolve(String(reader.result).split(",")[1]);reader.readAsDataURL(file);});}
async function uploadMaterial(){
  if(materialsBusy||!canSend())return;
  const file=$("materialFile").files[0],courseSheet=$("materialCourse").value,title=$("materialTitle").value.trim(),category=$("materialCategory").value;
  if(!file||!file.size||file.size>10*1024*1024){message("materialsMsg","Select a non-empty file no larger than 10 MiB.");return;}
  const token=adminToken,b=$("uploadBtn");materialsBusy=true;loading(b,true,"Uploading…");$("materialCourse").disabled=true;clear("materialsMsg");
  try{
    const base64=await readFile(file);if(token!==adminToken)return;
    const uploaded=assertSuccess(await api("adminUploadMaterial",{adminToken:token,courseSheet,title,category,fileName:file.name,base64}));if(!uploaded.success)throw new Error("Upload confirmation missing.");
    if(token!==adminToken)return;
    $("materialTitle").value="";$("materialFile").value="";message("materialsMsg","Material uploaded and published.","success");await loadMaterials();
  }catch(e){if(token===adminToken)message("materialsMsg",e.message+" Refresh the list before retrying if the upload might have succeeded.");}
  finally{if(token===adminToken){materialsBusy=false;loading(b,false);$("materialCourse").disabled=false;}}
}
async function updateMaterial(m,title,cat,isActive,item,b){
  if(materialsBusy||!canSend()||b.disabled)return;
  const token=adminToken,controls=[...item.querySelectorAll("button,input,select")];materialsBusy=true;controls.forEach(c=>c.disabled=true);clear("materialsMsg");
  try{
    assertSuccess(await api("adminUpdateMaterial",{adminToken:token,materialId:m.materialId,rowVersion:m.rowVersion,title:title.value.trim(),category:cat.value,isActive}));
    if(token!==adminToken)return;
    message("materialsMsg","Material updated.","success");await loadMaterials();
  }catch(e){if(token===adminToken)message("materialsMsg",e.message);}
  finally{if(token===adminToken){materialsBusy=false;controls.forEach(c=>c.disabled=false);}}
}
async function adminDownload(m,b){
  if(!canSend())return;
  const token=adminToken;loading(b,true,"Preparing…");
  try{const data=assertSuccess(await api("adminDownloadMaterial",{adminToken:token,materialId:m.materialId}));if(token===adminToken)downloadFile(data);}
  catch(e){if(token===adminToken)message("materialsMsg",e.message);}
  finally{loading(b,false);}
}
function resetAdminLocal(keepHandle=false){
  closeVaultDialog(true);if(offlineHandle&&!keepHandle)offlineHandle.active=false;
  if(returningOffline)returningOffline.handle.active=false;
  adminLocalOnly=false;adminUser="";offlineHandle=null;offlineState=null;returningOffline=null;stateTail=Promise.resolve();offlineError="";syncBlocked=false;syncBusy=false;preparing=false;queueWriting=false;lastListAt=0;
  adminToken="";role="";requests=[];selected=null;++requestVersion;++usersVersion;++materialsVersion;resetReview(false);requestPlaceholder("Sign in to load requests.");
  $("adminName").textContent="Administrator";$("adminRole").textContent="Admin";$("adminAvatar").textContent="A";$("adminQueueList").replaceChildren();clear("adminQueueMsg");
  $("adminMaterials").replaceChildren();$("users").replaceChildren();$("materialTitle").value="";$("materialFile").value="";$("materialCourse").replaceChildren(node("option","","Select course"));$("newUser").value="";$("newUserPw").value="";$("password").value="";$("requestSearch").value="";$("requestStatus").value="";["countAll","countPending","countRejected"].forEach(id=>$(id).textContent="—");
  reviewBusy=false;requestsLoading=false;materialsBusy=false;coursesLoaded=false;courseLoadPromise=null;["refresh","refreshUsers","refreshMaterials","uploadBtn","materialCourse"].forEach(id=>{$(id).disabled=false;if($(id).dataset.oldLabel)loading($(id),false);});
  clear("msg");clear("materialsMsg");clear("loginMsg");show($("dashboard"),false);show($("login"),true);show($("adminNav"),false);$("username").value="";$("username").focus();syncOfflineUI();
}
async function handleLogout(){
  const token=adminToken;resetAdminLocal();
  try{if(token)assertSuccess(await api("adminLogout",{adminToken:token}));}
  catch(e){if(!adminToken)message("loginMsg","Signed out locally, but server logout could not be confirmed. Close this tab.","warning");}
}
$("loginForm").addEventListener("submit",e=>{e.preventDefault();handleLogin();});
$("refresh").addEventListener("click",loadRequests);
$("requestSearch").addEventListener("input",renderRequests);$("requestStatus").addEventListener("change",renderRequests);
$("approve").addEventListener("click",()=>reviewRequest("APPROVE"));$("reject").addEventListener("click",()=>reviewRequest("REJECT"));
$("createForm").addEventListener("submit",e=>{e.preventDefault();createAdmin();});$("refreshUsers").addEventListener("click",loadUsers);
$("refreshMaterials").addEventListener("click",refreshMaterials);$("materialCourse").addEventListener("change",()=>{clear("materialsMsg");loadMaterials();});$("uploadForm").addEventListener("submit",e=>{e.preventDefault();uploadMaterial();});
$("logout").addEventListener("click",handleLogout);
syncOfflineUI();refreshVaultPresence();
