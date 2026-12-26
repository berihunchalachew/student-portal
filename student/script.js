// Verify this URL is the CURRENT production deployment before publishing.
// For staging, replace it with your separate test deployment's /exec URL.
const API_URL = "https://script.google.com/macros/s/AKfycbzb9jXloA1kFxAHJHIYbJ-fHt8aMxFmXVTQo9_EsTSgWe42-ydRHQDAVEtRMpRQOPFt2g/exec";
const $ = id => document.getElementById(id);
const categories=["Lecture notes","Slides","Assignment","Lab manual","Reference","Past examination","Other"];
async function api(action,data={}){
  if(navigator.onLine===false)throw new Error("You are offline. Connect to the internet to perform this action.");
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

if("scrollRestoration" in history)history.scrollRestoration="manual";
const SESSION_KEY="ddu.student.session.v3";
let sessionToken="",courseSheet="",courseLabel="",studentId="",passwordSetupToken="",passwordSetupPurpose="",otpContext=null;
let page="results",accountBusy=false,materialsVersion=0,resultsVersion=0,courseVersion=0;
// Offline access is independent of the server session. Only one opted-in account/course
// can be stored on this browser profile; the copy is encrypted before it is persisted.
const vault=window.DDUVault;
let localOnly=false,vaultHandle=null,lastStudent=null,lastResultAt=null,lastMaterials=null,lastMaterialsAt=null;
let vaultMode="",vaultBusy=false,vaultEpoch=0,storageError="",restoringSession=false,restoreVersion=0,resumeAfterOnline=null;
const privateLabel=label=>/password|passphrase|\bpin\b|otp|token|secret|session|telegram|chat\s*id|api\s*key|auth|hash|salt|credential|verification\s*code/i.test(String(label).replace(/[_-]/g," "));
const scalar=value=>value==null?"":(["string","number","boolean"].includes(typeof value)?value:"");
function cleanStudent(student){
  const fields=Object.create(null);
  for(const [label,value] of Object.entries(student.profile||{}))if(!privateLabel(label)&&!["__proto__","constructor","prototype"].includes(label))fields[label]=scalar(value);
  const assessments=(Array.isArray(student.assessments)?student.assessments:[]).filter(a=>a&&typeof a.label==="string"&&!privateLabel(a.label)).map(a=>({label:a.label,value:scalar(a.value)}));
  return {profile:fields,assessments};
}
function cleanMaterials(materials){
  return (Array.isArray(materials)?materials:[]).filter(m=>m&&typeof m==="object").map(m=>({title:String(scalar(m.title)),category:String(scalar(m.category)),fileName:String(scalar(m.fileName)),sizeBytes:Number(m.sizeBytes)||0,uploadedAt:String(scalar(m.uploadedAt))}));
}
function identity(){
  return {id:String(lastStudent?.profile?.["Student ID"]||studentId||"").trim(),courseSheet:String(courseSheet||""),courseLabel:String(courseLabel||courseSheet||"")};
}
function sameIdentity(a,b){return !!a?.id&&a.id===b?.id&&a.courseSheet===b?.courseSheet;}
function makeSnapshot(){
  const who=identity();if(!who.id||!who.courseSheet||!lastStudent||!Number.isFinite(lastResultAt))throw new Error("Load your results with a verified online account first.");
  return {v:1,identity:who,student:lastStudent,resultAt:lastResultAt,materials:lastMaterials,materialsAt:lastMaterialsAt,page};
}
const fullDate=value=>Number.isFinite(value)?new Date(value).toLocaleString():"Not saved yet";
function recordResult(student){
  lastStudent=cleanStudent(student);lastResultAt=Date.now();
  renderStudent(student,lastResultAt);persistLatest();
}
function persistLatest(){
  if(!vaultHandle||(!sessionToken&&!localOnly)||!lastStudent)return;
  const active=vaultHandle;
  try{
    vault.save(active,makeSnapshot()).then(()=>{if(active===vaultHandle){storageError="";syncOfflineUI();}}).catch(e=>{
      if(active!==vaultHandle)return;
      storageError=e.message;syncOfflineUI();
    });
  }catch(e){storageError=e.message;syncOfflineUI();}
}
function displayOfflineMaterialList(){
  const container=$("studentMaterials");container.replaceChildren();
  clear("materialsMsg");
  if(lastMaterials===null){
    $("materialCount").textContent="";
    container.append(node("p","muted","No course material list has been saved yet. Open this page while online to save the list."));
  }else{
    $("materialCount").textContent=lastMaterials.length+" saved resource"+(lastMaterials.length===1?"":"s");
    if(!lastMaterials.length)container.append(node("p","muted","No resources were listed when this course page was last loaded."));
    for(const m of lastMaterials){
      const item=node("article","material-item"),resource=node("div","resource"),info=node("div");
      info.append(node("div","material-title",m.title||m.fileName),node("div","material-meta",m.category+" · "+sizeLabel(m.sizeBytes)),node("div","material-meta",m.fileName),node("div","material-meta","Published "+formatDate(m.uploadedAt)));
      resource.append(node("span","file-icon",fileExtension(m.fileName)),info);item.append(resource);container.append(item);
    }
  }
  const link=node("a","btn btn-outline-primary","Open saved course files");link.href="offline.html";
  container.append(link);
  message("materialsMsg","Saved list: "+fullDate(lastMaterialsAt)+". Only files explicitly saved on this device can be opened without internet.","info");
}
function syncOfflineUI(){
  const available=!!vault?.supported(),existing=available&&vault.exists(),online=navigator.onLine!==false,inPortal=!!sessionToken||localOnly,readOnly=localOnly||!online;
  show($("onlineLoginArea"),online);
  $("signinTitle").textContent=online?"Student sign in":"Offline sign in";
  $("signinDescription").textContent=online?"Choose your course and enter your credentials.":"No internet connection. Unlock a previously saved copy.";
  $("offlineSignIn").hidden=!existing||inPortal;
  $("offlineForgetLogin").hidden=!existing||inPortal;
  $("offlineLoginNote").textContent=existing?"Unlock the encrypted copy of your last viewed results and course page with your device passphrase.":online?"Enable offline access after signing in online to keep a private copy of your last result on this device.":"No saved result is available. Sign in online once and enable offline access.";
  if(!available)$("offlineLoginNote").textContent="Secure offline-result storage is unavailable in this browser. Saved course files may still be available.";
  $("offlineEnable").hidden=!available||!sessionToken||readOnly;
  $("offlineEnable").textContent=existing?"Replace offline copy / passphrase":"Enable offline access";
  $("offlineResume").hidden=!available||!existing||!!vaultHandle||!sessionToken||readOnly;
  $("offlineForgetPortal").hidden=!existing||!inPortal;
  $("offlineGoOnline").hidden=!localOnly||!online;
  $("logout").textContent=localOnly?"Lock offline copy":"Sign out";
  $("offlineControlStatus").textContent=storageError?"Offline copy not updated: "+storageError:
    localOnly?"Encrypted copy unlocked on this device. No server authentication.":vaultHandle?"Offline syncing enabled for this account. Last loaded results: "+fullDate(lastResultAt):
    existing?"A saved copy exists. Unlock offline syncing to update it, or replace it for this account.":"Enable a private offline copy for this account. Use only your own device.";
  $("offlineStatus").hidden=!inPortal||!readOnly;
  $("offlineStatus").textContent=(localOnly?"Read-only saved copy. ":"You are offline. Displaying last loaded data. ")+"Results last loaded: "+fullDate(lastResultAt)+". Sign in online to receive current results.";
  $("offlinePasswordNotice").hidden=!readOnly;show($("changeForm"),!readOnly);
  $("refreshResults").disabled=readOnly||!!$("refreshResults").dataset.oldLabel;
  $("refreshMaterials").disabled=readOnly||!!$("refreshMaterials").dataset.oldLabel;
}
function openVaultDialog(mode){
  if(vaultBusy||!vault?.supported())return;
  if(mode==="create"||mode==="resume"){
    if(!sessionToken||localOnly||navigator.onLine===false)return;
    try{makeSnapshot();}catch(e){message("portalMsg",e.message,"warning");return;}
  }else{
    if(restoringSession){
      // The browser can report online even when the network or Apps Script is unreachable.
      // Let the student use the offline copy without waiting for automatic session restoration.
      ++restoreVersion;restoringSession=false;deleteSession();setAccountBusy(false,"passwordLogin");clear("loginAlert");
    }
    if(sessionToken||localOnly||accountBusy||!vault.exists()){if(accountBusy)message("loginAlert","Wait for the current sign-in request to finish, then try offline sign in.","warning");return;}
  }
  if(mode==="create"&&vault.exists()&&!confirm("Replace the existing encrypted offline copy on this device? This removes the previous account's saved result and passphrase."))return;
  vaultMode=mode;++vaultEpoch;clear("offlineVaultAlert");
  $("offlinePassphrase").value="";$("offlinePassphraseConfirm").value="";
  const creating=mode==="create";
  $("offlineVaultTitle").textContent=creating?"Enable offline access":mode==="resume"?"Unlock offline syncing":"Offline sign in";
  $("offlineVaultDescription").textContent=creating?"Choose a strong, separate passphrase (at least 12 characters). Your latest results, material list and last page will be encrypted on this device. A forgotten passphrase cannot be recovered. Do not use a shared device.":mode==="resume"?"Enter the passphrase for this same account and course to update its saved copy automatically while you use the portal.":"Unlock the last saved result and page. This is a local read-only view, not a server login.";
  $("offlineConfirmField").hidden=!creating;$("offlinePassphraseConfirm").required=creating;
  $("offlinePassphrase").minLength=creating?12:1;
  $("offlineVaultSubmit").textContent=creating?"Enable offline access":"Unlock";
  if(typeof $("offlineVaultDialog").showModal!=="function"){message(sessionToken?"portalMsg":"loginAlert","This browser does not support the secure offline dialog.","warning");return;}
  $("offlineVaultDialog").showModal();$("offlinePassphrase").focus();
}
function closeVaultDialog(force=false){
  if(vaultBusy&&!force)return;
  ++vaultEpoch;vaultMode="";$("offlinePassphrase").value="";$("offlinePassphraseConfirm").value="";clear("offlineVaultAlert");
  if($("offlineVaultDialog").open)$("offlineVaultDialog").close();
}
async function submitVault(e){
  e.preventDefault();if(vaultBusy||!vaultMode)return;
  const mode=vaultMode,epoch=vaultEpoch,token=sessionToken,passphrase=$("offlinePassphrase").value,confirmPass=$("offlinePassphraseConfirm").value;
  if(mode==="create"&&(passphrase.length<12||passphrase!==confirmPass||!passphrase.trim()))return message("offlineVaultAlert","Enter matching passphrases of at least 12 characters.");
  const valid=()=>epoch===vaultEpoch&&token===sessionToken&&!localOnly&&(mode==="unlock"?!sessionToken&&!accountBusy:!!sessionToken&&navigator.onLine!==false);
  vaultBusy=true;loading($("offlineVaultSubmit"),true,mode==="create"?"Encrypting…":"Unlocking…");clear("offlineVaultAlert");
  // Clear the password inputs promptly; they are never persisted or sent to the API.
  $("offlinePassphrase").value="";$("offlinePassphraseConfirm").value="";
  try{
    if(mode==="create"){
      const newHandle=await vault.create(passphrase,makeSnapshot(),valid);
      if(!valid())return;
      if(vaultHandle)vaultHandle.active=false;vaultHandle=newHandle;
      persistLatest();storageError="";message("portalMsg","Offline access enabled on this device.","success");
    }else{
      const result=await vault.unlock(passphrase);
      if(!valid())return;
      if(mode==="resume"){
        if(!sameIdentity(identity(),result.snapshot.identity))throw new Error("This saved copy belongs to a different account or course. Replace it explicitly to save this account instead.");
        if(vaultHandle)vaultHandle.active=false;vaultHandle=result.handle;
        if(lastMaterials===null){lastMaterials=result.snapshot.materials;lastMaterialsAt=result.snapshot.materialsAt;}
        persistLatest();storageError="";message("portalMsg","Offline syncing unlocked.","success");
      }else{
        enterOfflineView(result);
      }
    }
    closeVaultDialog(true);syncOfflineUI();
  }catch(err){if(epoch===vaultEpoch)message("offlineVaultAlert",err.message||"Could not open offline storage.");}
  finally{vaultBusy=false;loading($("offlineVaultSubmit"),false);}
}
function enterOfflineView({snapshot,handle}){
  // No token is loaded or created; the passphrase only decrypts the local snapshot.
  deleteSession();sessionToken="";localOnly=true;vaultHandle=handle;resumeAfterOnline=null;storageError="";
  ++courseVersion;++resultsVersion;++materialsVersion;
  clearOtp();$("password").value="";$("setupNewPassword").value="";$("confirmPassword").value="";
  $("studentId").value="";$("newPassword").value="";$("changeConfirm").value="";
  courseSheet=snapshot.identity.courseSheet;courseLabel=snapshot.identity.courseLabel;studentId=snapshot.identity.id;
  lastStudent=snapshot.student;lastResultAt=snapshot.resultAt;lastMaterials=snapshot.materials;lastMaterialsAt=snapshot.materialsAt;
  clear("portalMsg");clear("loginAlert");clear("pwAlert");
  show($("signinShell"),false);show($("resultPanel"),true);
  renderStudent(lastStudent,lastResultAt);setPage(snapshot.page);syncOfflineUI();
}
function forgetOffline(){
  if(!vault?.exists()||!confirm("Delete the encrypted offline results and saved page from this browser? Existing downloaded course files are managed separately."))return;
  try{
    if(vaultHandle)vaultHandle.active=false;vaultHandle=null;resumeAfterOnline=null;vault.remove();storageError="";
    if(localOnly)resetLocal("Offline copy deleted.");
    else syncOfflineUI();
  }catch(e){message(sessionToken||localOnly?"portalMsg":"loginAlert",e.message,"warning");}
}
function onNetworkChange(){
  if(navigator.onLine===false){
    // Preserve the active in-memory view but do not persist a server token for offline sign-in.
    deleteSession();
    if((sessionToken||localOnly)&&page==="materials")displayOfflineMaterialList();
  }else if(sessionToken&&!localOnly){
    writeSession();syncOfflineUI();refreshResults();if(page==="materials")loadMaterials();
  }else if(!localOnly&&!accountBusy)loadCourses();
  syncOfflineUI();
}
$("offlineSignIn").addEventListener("click",()=>openVaultDialog("unlock"));
$("offlineEnable").addEventListener("click",()=>openVaultDialog("create"));
$("offlineResume").addEventListener("click",()=>openVaultDialog("resume"));
$("offlineForgetLogin").addEventListener("click",forgetOffline);
$("offlineForgetPortal").addEventListener("click",forgetOffline);
$("offlineGoOnline").addEventListener("click",()=>{
  if(!localOnly||navigator.onLine===false)return;
  const previous={handle:vaultHandle,snapshot:makeSnapshot()};
  resetLocal("Sign in online to refresh your results.");resumeAfterOnline=previous;
});
$("offlineVaultForm").addEventListener("submit",submitVault);
$("offlineVaultClose").addEventListener("click",()=>closeVaultDialog());
$("offlineVaultCancel").addEventListener("click",()=>closeVaultDialog());
$("offlineVaultDialog").addEventListener("cancel",e=>{e.preventDefault();closeVaultDialog();});
window.addEventListener("online",onNetworkChange);
window.addEventListener("offline",onNetworkChange);
window.addEventListener("storage",e=>{
  if(e.key!==vault?.storageKey&&e.key!==null)return;
  if(resumeAfterOnline&&!vault.isCurrent(resumeAfterOnline.handle))resumeAfterOnline=null;
  if(vaultHandle&&!vault.isCurrent(vaultHandle)){
    vaultHandle.active=false;vaultHandle=null;
    if(localOnly)resetLocal("The offline copy changed in another tab. Unlock it again.");
    else{storageError="The offline copy changed in another tab. Unlock it again.";syncOfflineUI();}
  }else syncOfflineUI();
});
window.addEventListener("pageshow",e=>{if(e.persisted&&localOnly)resetLocal("Unlock your offline copy again.");});

function writeSession(){
  try{if(navigator.onLine!==false&&sessionToken&&!localOnly)sessionStorage.setItem(SESSION_KEY,JSON.stringify({token:sessionToken,courseSheet,courseLabel}));}catch(e){}
}
function readSession(){
  try{const s=JSON.parse(sessionStorage.getItem(SESSION_KEY)||"null");return s&&/^[a-f0-9]{64}$/.test(s.token)?s:null;}catch(e){return null;}
}
function deleteSession(){try{sessionStorage.removeItem(SESSION_KEY);}catch(e){}}
function clearOtp(){
  otpContext=null;passwordSetupToken="";passwordSetupPurpose="";$("otp").value="";show($("otpArea"),false);
}
function loginInputChanged(){if(!accountBusy)clearOtp();}
$("course").addEventListener("change",loginInputChanged);$("studentId").addEventListener("input",loginInputChanged);
function setAccountBusy(yes,buttonId,label){
  accountBusy=yes;
  for(const id of ["passwordLogin","sendOtp","verifyOtp","completePasswordSetup","cancelSetup","course","studentId","password","otp","setupNewPassword","confirmPassword"])$(id).disabled=yes;
  if(buttonId)loading($(buttonId),yes,label);
}
async function loadCourses(){
  const v=++courseVersion;if(localOnly||navigator.onLine===false)return;
  try{
    const data=assertSuccess(await api("getCourses"));if(v!==courseVersion||sessionToken||localOnly)return;
    const first=node("option","","Select course / section");first.value="";
    const options=(data.courses||[]).map(c=>{const o=node("option","",c.name||c.sheet);o.value=c.sheet;return o;});
    $("course").replaceChildren(first,...options);
    if(options.some(o=>o.value===courseSheet))$("course").value=courseSheet;
    if(!options.length)message("loginAlert","No active courses are currently available.","warning");
  }catch(e){if(v===courseVersion&&!sessionToken&&!localOnly){$("course").replaceChildren(node("option","","Could not load courses"));$("course").firstChild.value="";message("loginAlert",e.message+" Reload to retry.");}}
}
function captureIdentity(){
  courseSheet=$("course").value;courseLabel=$("course").selectedOptions[0]?.textContent||courseSheet;studentId=$("studentId").value.trim();
  return !!courseSheet&&!!studentId;
}
function setPage(next){
  page=next;
  show($("resultsPage"),next==="results");show($("materialsPage"),next==="materials");show($("passwordPage"),next==="password");
  document.querySelectorAll(".nav-link").forEach(b=>{b.classList.toggle("active",b.dataset.page===next);if(b.dataset.page===next)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current");});
  if(next==="materials"){if(localOnly||navigator.onLine===false)displayOfflineMaterialList();else loadMaterials();}
  persistLatest();syncOfflineUI();
}
document.querySelectorAll(".nav-link").forEach(b=>b.addEventListener("click",()=>setPage(b.dataset.page)));
function enterPortal(data){
  if(!data||!data.sessionToken||!data.student)throw new Error("The server did not return a valid student session.");
  const previous=resumeAfterOnline;resumeAfterOnline=null;
  localOnly=false;vaultHandle=null;lastStudent=null;lastResultAt=null;lastMaterials=null;lastMaterialsAt=null;storageError="";
  sessionToken=data.sessionToken;writeSession();clearOtp();$("password").value="";$("setupNewPassword").value="";$("confirmPassword").value="";
  clear("loginAlert");clear("setupAlert");clear("pwAlert");clear("portalMsg");
  show($("signinShell"),false);show($("resultPanel"),true);
  recordResult(data.student);
  if(previous&&sameIdentity(identity(),previous.snapshot.identity)&&vault.isCurrent(previous.handle)){
    vaultHandle=previous.handle;lastMaterials=previous.snapshot.materials;lastMaterialsAt=previous.snapshot.materialsAt;
    setPage(previous.snapshot.page);persistLatest();
  }else setPage("results");
  syncOfflineUI();
}
async function handlePasswordLogin(){
  if(accountBusy||localOnly||!captureIdentity())return message("loginAlert","Select a course and enter Student ID and password.");
  const password=$("password").value;if(!password)return message("loginAlert","Enter your password.");
  setAccountBusy(true,"passwordLogin","Signing in…");clear("loginAlert");
  try{
    const data=await api("passwordLogin",{courseSheet,studentId,password});
    if(data.error){
      message("loginAlert",data.passwordSetupRequired?"Use Telegram OTP to create your private password.":data.error,data.passwordSetupRequired?"warning":"danger");
      return;
    }
    enterPortal(data);
  }catch(e){message("loginAlert",e.message);}
  finally{setAccountBusy(false,"passwordLogin");}
}
async function handleSendOtp(){
  if(accountBusy)return;
  if(!captureIdentity())return message("loginAlert","Select a course and enter Student ID.");
  setAccountBusy(true,"sendOtp","Sending OTP…");clear("loginAlert");clearOtp();
  const context={courseSheet,studentId};
  try{
    const data=assertSuccess(await api("requestOtp",context));
    passwordSetupPurpose=data.purpose||"";otpContext={...context,purpose:passwordSetupPurpose};show($("otpArea"),true);
    message("loginAlert",data.message||"OTP sent to your verified Telegram account.","success");
  }catch(e){message("loginAlert",e.message);}
  finally{setAccountBusy(false,"sendOtp");if(otpContext)$("otp").focus();}
}
async function handleVerifyOtp(){
  if(accountBusy)return;
  const code=$("otp").value.trim();
  if(!otpContext||!/^\d{6}$/.test(code))return message("loginAlert","Request an OTP and enter the six-digit code.");
  setAccountBusy(true,"verifyOtp","Verifying…");
  try{
    const data=assertSuccess(await api("verifyOtp",{...otpContext,otp:code}));
    if(!data.passwordSetupRequired||!data.passwordSetupToken)throw new Error("Password setup token was not returned.");
    passwordSetupToken=data.passwordSetupToken;passwordSetupPurpose=data.purpose||otpContext.purpose;
    const reset=passwordSetupPurpose==="RESET";$("passwordSetupTitle").textContent=reset?"Reset your password":"Create your password";
    $("passwordSetupMessage").textContent=reset?"Your identity is verified. Set a new password.":"Your identity is verified. Create a private password.";
    $("password").value="";$("otp").value="";$("setupNewPassword").value="";$("confirmPassword").value="";
    clear("setupAlert");show($("loginPanel"),false);show($("passwordSetupPanel"),true);
  }catch(e){message("loginAlert",e.message);}
  finally{setAccountBusy(false,"verifyOtp");if(passwordSetupToken)$("setupNewPassword").focus();}
}
async function handleCompletePasswordSetup(){
  if(accountBusy)return;
  const newPassword=$("setupNewPassword").value;
  if(!passwordSetupToken)return message("setupAlert","Request a new OTP to continue.");
  if(newPassword.length<8||newPassword!==$("confirmPassword").value)return message("setupAlert","Enter matching passwords of at least 8 characters.");
  setAccountBusy(true,"completePasswordSetup","Saving password…");clear("setupAlert");
  try{enterPortal(assertSuccess(await api("completePasswordSetup",{passwordSetupToken,newPassword})));}
  catch(e){message("setupAlert",e.message);}
  finally{setAccountBusy(false,"completePasswordSetup");}
}
function cancelSetup(){
  if(accountBusy)return;
  clearOtp();$("setupNewPassword").value="";$("confirmPassword").value="";
  show($("passwordSetupPanel"),false);show($("loginPanel"),true);clear("setupAlert");
}
function renderStudent(student,loadedAt=Date.now()){
  const p=student.profile||{},name=[p["First Name"],p["Father Name"],p["GFather Name"]].filter(Boolean).join(" ")||p["Student ID"]||studentId||"Student";
  $("studentName").textContent=name;$("studentAvatar").textContent=String(name).slice(0,1).toUpperCase();$("studentCourse").textContent=courseLabel||courseSheet||"Current course";
  $("welcomeStudent").textContent="Welcome, "+(p["First Name"]||name);$("welcomeCourse").textContent=courseLabel||courseSheet||"Your academic records";
  const info=document.createDocumentFragment(),table=document.createDocumentFragment();
  for(const [key,val] of Object.entries(p)){
    if(String(key).trim().toLowerCase()==="password")continue;
    const field=node("div","profile-field");field.append(node("span","label",key),node("span","value",val==null||val===""?"—":val));info.append(field);
  }
  for(const a of student.assessments||[]){
    if(String(a.label||"").trim().toLowerCase()==="password")continue;
    const row=node("tr");row.append(node("td","",a.label??""),node("td","",a.value==null||a.value===""?"—":a.value));table.append(row);
  }
  if(!table.childNodes.length){const tr=node("tr"),td=node("td","empty","No assessment results available.");td.colSpan=2;tr.append(td);table.append(tr);}
  if(!info.childNodes.length)info.append(node("p","muted","No profile fields available."));
  $("profile").replaceChildren(info);$("assessmentRows").replaceChildren(table);
  $("resultUpdated").textContent="Last loaded "+fullDate(loadedAt);
}
async function refreshResults(){
  const token=sessionToken,b=$("refreshResults");if(!token||b.disabled||localOnly||navigator.onLine===false)return;const v=++resultsVersion;
  loading(b,true,"Refreshing…");clear("portalMsg");
  try{
    const data=assertSuccess(await api("getStudent",{sessionToken:token}));
    if(token!==sessionToken||v!==resultsVersion)return;
    if(!data.student)throw new Error("Results were not returned.");
    recordResult(data.student);
  }catch(e){if(token===sessionToken&&v===resultsVersion){if(/session expired|student record not found|unauthorized/i.test(e.message)){resetLocal("Your session has expired. Please sign in again.");}else message("portalMsg",e.message+" Displayed results have not been refreshed.","warning");}}
  finally{if(token===sessionToken&&v===resultsVersion){loading(b,false);syncOfflineUI();}}
}
function resetLocal(notice=""){
  closeVaultDialog(true);++restoreVersion;restoringSession=false;resumeAfterOnline=null;localOnly=false;vaultHandle=null;lastStudent=null;lastResultAt=null;lastMaterials=null;lastMaterialsAt=null;storageError="";
  sessionToken="";deleteSession();++materialsVersion;++resultsVersion;++courseVersion;clearOtp();studentId="";courseSheet="";courseLabel="";$("studentId").value="";$("studentAvatar").textContent="S";$("studentCourse").textContent="";$("materialCount").textContent="";
  $("profile").replaceChildren();$("assessmentRows").replaceChildren();$("studentMaterials").replaceChildren();$("resultUpdated").textContent="";$("studentName").textContent="";$("welcomeStudent").textContent="Welcome";$("welcomeCourse").textContent="";$("newPassword").value="";$("changeConfirm").value="";$("password").value="";
  clear("portalMsg");clear("materialsMsg");clear("pwAlert");clear("loginAlert");clear("setupAlert");
  show($("resultPanel"),false);show($("signinShell"),true);show($("passwordSetupPanel"),false);show($("loginPanel"),true);
  for(const id of ["refreshResults","refreshMaterials","changePassword"]){if($(id).dataset.oldLabel)loading($(id),false);}
  if(notice)message("loginAlert",notice,"warning");
  syncOfflineUI();loadCourses();
}
async function handleChangePassword(){
  const token=sessionToken,b=$("changePassword"),newPassword=$("newPassword").value;
  if(!token||b.disabled||localOnly||navigator.onLine===false)return;
  if(newPassword.length<8||newPassword!==$("changeConfirm").value)return message("pwAlert","Enter matching passwords of at least 8 characters.");
  loading(b,true,"Updating…");clear("pwAlert");
  try{
    const data=assertSuccess(await api("changePassword",{sessionToken:token,newPassword}));
    if(token!==sessionToken)return;
    $("newPassword").value="";$("changeConfirm").value="";
    if(data.reauthenticate){resetLocal("Password changed. Please sign in with your new password.");}
    else message("pwAlert",data.message||"Password changed successfully.","success");
  }catch(e){if(token===sessionToken)message("pwAlert",e.message);}
  finally{if(token===sessionToken)loading(b,false);}
}
async function handleLogout(){
  const token=sessionToken;resetLocal();
  try{if(token)assertSuccess(await api("logout",{sessionToken:token}));}
  catch(e){if(!sessionToken)message("loginAlert","Signed out locally, but server logout could not be confirmed. Close this tab.","warning");}
}
async function loadMaterials(){
  if(localOnly||navigator.onLine===false){displayOfflineMaterialList();return;}
  const token=sessionToken;if(!token)return;const v=++materialsVersion,b=$("refreshMaterials");
  if(!b.disabled)loading(b,true,"Loading…");
  clear("materialsMsg");$("studentMaterials").replaceChildren(node("p","muted","Loading course materials…"));$("materialCount").textContent="";
  try{
    const data=assertSuccess(await api("studentListMaterials",{sessionToken:token}));
    if(token!==sessionToken||v!==materialsVersion)return;
    const materials=Array.isArray(data.materials)?data.materials:[];lastMaterials=cleanMaterials(materials);lastMaterialsAt=Date.now();persistLatest();
    if(navigator.onLine===false){displayOfflineMaterialList();return;}
    $("materialCount").textContent=materials.length+" resource"+(materials.length===1?"":"s");
    if(!materials.length){$("studentMaterials").replaceChildren(node("p","muted","Your instructor has not published materials for this course yet."));return;}
    const f=document.createDocumentFragment();
    materials.forEach(m=>{
      const item=node("article","material-item"),resource=node("div","resource"),info=node("div");
      info.append(node("div","material-title",m.title),node("div","material-meta",m.category+" · "+sizeLabel(m.sizeBytes)),node("div","material-meta",m.fileName),node("div","material-meta","Published "+formatDate(m.uploadedAt)));
      resource.append(node("span","file-icon",fileExtension(m.fileName)),info);
      const actions=node("div","item-actions");
      const download=button("Download file","btn-sm btn-outline-primary",async()=>{
        if(download.disabled||token!==sessionToken)return;
        loading(download,true,"Preparing…");
        try{const response=assertSuccess(await api("studentDownloadMaterial",{sessionToken:token,materialId:m.materialId}));if(token===sessionToken)downloadFile(response);}
        catch(e){if(token===sessionToken)message("materialsMsg",e.message);}
        finally{loading(download,false);}
      });
      const save=button("Save for offline","btn-sm btn-outline-secondary",async()=>{
        if(!confirm("Save this course file on this device? Anyone using this browser profile may access it."))return;
        loading(save,true,"Saving…");
        try{const response=assertSuccess(await api("studentDownloadMaterial",{sessionToken:token,materialId:m.materialId}));if(token!==sessionToken)return;await window.DDUOffline.save(response);message("materialsMsg","File saved for offline access on this device.","success");}
        catch(e){if(token===sessionToken)message("materialsMsg",e.message);}
        finally{loading(save,false);}
      });
      actions.append(download,save);item.append(resource,actions);f.append(item);
    });
    $("studentMaterials").replaceChildren(f);
  }catch(e){if(token===sessionToken&&v===materialsVersion){
    if(/session expired|unauthorized/i.test(e.message))resetLocal("Session expired. Please sign in again.");
    else if(lastMaterials!==null){displayOfflineMaterialList();message("materialsMsg",e.message+" Showing the saved material list from "+fullDate(lastMaterialsAt)+".","warning");}
    else{message("materialsMsg",e.message);$("studentMaterials").replaceChildren(node("p","muted","Could not load materials. Refresh to try again."));}
  }}finally{if(token===sessionToken&&v===materialsVersion){loading(b,false);syncOfflineUI();}}
}
async function init(){
  syncOfflineUI();
  if(navigator.onLine===false){deleteSession();return;}
  const s=readSession();
  if(s){
    const version=++restoreVersion;restoringSession=true;setAccountBusy(true,"passwordLogin","Restoring session…");
    try{
      const data=assertSuccess(await api("getStudent",{sessionToken:s.token}));
      if(version!==restoreVersion)return;
      if(!data.student)throw new Error("No student record returned.");
      courseSheet=String(s.courseSheet||"");courseLabel=String(s.courseLabel||"");enterPortal({...data,sessionToken:s.token});return;
    }catch(e){if(version!==restoreVersion)return;deleteSession();message("loginAlert","Please sign in again to access current results.","warning");}
    finally{if(version===restoreVersion){restoringSession=false;setAccountBusy(false,"passwordLogin");}}
  }
  await loadCourses();
}
$("loginForm").addEventListener("submit",e=>{e.preventDefault();handlePasswordLogin();});
$("sendOtp").addEventListener("click",handleSendOtp);$("otpForm").addEventListener("submit",e=>{e.preventDefault();handleVerifyOtp();});
$("setupForm").addEventListener("submit",e=>{e.preventDefault();handleCompletePasswordSetup();});$("cancelSetup").addEventListener("click",cancelSetup);
$("changeForm").addEventListener("submit",e=>{e.preventDefault();handleChangePassword();});
$("logout").addEventListener("click",handleLogout);$("refreshResults").addEventListener("click",refreshResults);$("refreshMaterials").addEventListener("click",loadMaterials);
init();
