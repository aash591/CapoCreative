import { escapeHTML as esc, validateContent, normalizeWhatsAppNumber, SOCIAL_PLATFORMS } from '/admin/content.mjs';

const $ = selector => document.querySelector(selector);
const publicImage = value => {
  if(value.startsWith('assets/uploads/') && session?.publicSiteUrl) return new URL(value,session.publicSiteUrl.replace(/\/?$/,'/')).href;
  return value.startsWith('assets/') ? `/${value}` : value;
};
let state, revision, session, activeTab = 'services', editing, busy = false, saveTimer, requiresFullPublish = false;
let draftQueue = Promise.resolve();
let publishedWhatsApp = '';
let localPreviewTimer, localPreviewVersion=0, localPreviewQueue=Promise.resolve();
const whatsappFingerprint = item => JSON.stringify({number:normalizeWhatsAppNumber(item?.number||item?.url||''),enabled:item?.enabled!==false});
const draftKey = 'capo-site-draft-v1';
const db = new Promise((resolve, reject) => {
  const request = indexedDB.open('capo-studio',1);
  request.onupgradeneeded = () => request.result.createObjectStore('drafts');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function draftStore(mode, value, key = draftKey) {
  const database = await db;
  return new Promise((resolve,reject) => {
    const tx = database.transaction('drafts',mode === 'get' ? 'readonly' : 'readwrite');
    const store = tx.objectStore('drafts');
    const request = mode === 'get' ? store.get(key) : mode === 'delete' ? store.delete(key) : store.put(value,key);
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
async function api(action, body) {
  const response = await fetch(`/api/admin/${action}`,{ credentials:'same-origin', ...(body === undefined ? {} : {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
  }) });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401) { $('#studio').hidden = true; $('#login').hidden = false; }
    const error = new Error(result.error || 'The request failed.');
    error.status = response.status;
    throw error;
  }
  return result;
}
function notice(message, kind = '', link) {
  const el = $('#notice');el.hidden = false;el.className = `notice ${kind}`;el.textContent = message;
  if (link) { const anchor = document.createElement('a');anchor.href=link;anchor.textContent='View commit';anchor.target='_blank';anchor.rel='noopener';el.append(anchor); }
}
function setBusy(value, label = 'Publishing…') {
  busy = value;
  $('#publish').disabled = value || !session.publishReady;
  $('#preview').disabled = value;
  $('#reset-changes').disabled = value || !state;
  $('#publish').textContent = value ? label : 'Publish to GitHub';
  $('.workspace').inert = value;
  $('.sidebar').inert = value;
  $('#full-site').disabled = value || requiresFullPublish;
}
function changed() {
  updateWhatsAppStatus();
  queueLocalPreview();
  $('#draft-status').textContent = 'Saving draft…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const snapshot = { data:structuredClone(state), revision };
    draftQueue = draftQueue.catch(()=>{}).then(()=>draftStore('put',snapshot));
    draftQueue.then(()=>$('#draft-status').textContent='Draft saved — Publish to update the website').catch(()=>notice('Your browser could not save the draft. Export it before leaving this page.','error'));
  },250);
}
function queueLocalPreview() {
  if(!session?.local || !state)return;
  clearTimeout(localPreviewTimer);
  const version=++localPreviewVersion;
  let data;
  try{data=validateContent(structuredClone(state),{draft:true});}catch{return;}
  localPreviewTimer=setTimeout(()=>{
    localPreviewQueue=localPreviewQueue.catch(()=>{}).then(async()=>{
      if(version!==localPreviewVersion || busy)return;
      await api('local-preview',{data});
      if(version===localPreviewVersion)$('#draft-status').textContent='Localhost preview updated — Publish for the live website';
    }).catch(error=>{if(version===localPreviewVersion)notice(`Local preview could not update: ${error.message}`,'error');});
  },500);
}
function renderLists() {
  for (const key of ['services','brands']) {
    $(`#${key}-count`).textContent = state[key].length;
    $(`#${key}-list`).innerHTML = state[key].length ? state[key].map((item,i) => `
      <article class="item-row"><img src="${esc(publicImage(item.image))}" alt="">
      <div><h3>${esc(item.title || item.name)}</h3><p>${esc(item.description || item.url || 'Client brand')}</p></div>
      <div class="item-controls">
        <button data-kind="${key}" data-action="edit" data-index="${i}">Edit</button>
        <button data-kind="${key}" data-action="up" data-index="${i}" aria-label="Move ${esc(item.title || item.name)} earlier" ${i===0?'disabled':''}>Earlier</button>
        <button data-kind="${key}" data-action="down" data-index="${i}" aria-label="Move ${esc(item.title || item.name)} later" ${i===state[key].length-1?'disabled':''}>Later</button>
        <button data-kind="${key}" data-action="delete" data-index="${i}">Remove</button>
      </div></article>`).join('') : `<div class="empty"><h2>${key==='brands'?'Good company belongs here.':'Start with what you do best.'}</h2><p>${key==='brands'?'Add a client name and logo. This section appears on your website once you publish your first brand.':'Add your first service with a name, description, and image.'}</p></div>`;
  }
}
function imageField(container, label, get, set) {
  container.innerHTML = `<div class="image-field"><img alt="${esc(label)} preview"><div><label>${esc(label)}<input type="text" placeholder="assets/… or https://…"></label><input type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label="Upload ${esc(label)}"><p class="help">PNG, JPG, WebP or GIF. Maximum 2 MB per image.</p></div></div>`;
  const image = container.querySelector('img'), url = container.querySelector('input[type=text]'), upload = container.querySelector('input[type=file]');
  function update() { const value = get() || '';image.src=publicImage(value) || '/assets/brand/favicon-192x192.png';url.value=value.startsWith('data:')?'':value;url.placeholder=value.startsWith('data:')?'Uploaded image selected':'assets/… or https://…'; }
  update();
  url.addEventListener('change',()=>{set(url.value.trim());update();});
  upload.addEventListener('change',async()=>{
    const file = upload.files[0];if(!file)return;
    if (file.size>2*1024*1024 || !['image/png','image/jpeg','image/webp','image/gif'].includes(file.type)) { alert('Choose a PNG, JPG, WebP or GIF image under 2 MB.');upload.value='';return; }
    try {
      const data = await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(file);});
      set(data);update();
    } catch { alert('This image could not be read.'); }
  });
}
function renderSettings() {
  for (const input of $('#settings-form').querySelectorAll('[name]')) input.value = state.settings[input.name] || '';
  const container=$('#branding-fields');container.replaceChildren();
  for (const [key,label] of [['logo','Header and footer logo'],['heroImage','Newspaper banner']]) {
    const field=document.createElement('div');container.append(field);
    imageField(field,label,()=>state.settings[key],value=>{state.settings[key]=value;changed();});
  }
  state.settings.socialLinks ||= Object.fromEntries(SOCIAL_PLATFORMS.map(platform=>[platform.key,{url:'',enabled:true}]));
  $('#social-fields').innerHTML=SOCIAL_PLATFORMS.map(platform=>{
    const item=state.settings.socialLinks[platform.key] ||= {url:'',enabled:true};
    const whatsapp=platform.key==='whatsapp';
    return `<div class="social-setting"><label for="social-${platform.key}">${platform.label}${whatsapp?' number':''}<input id="social-${platform.key}" data-social-url="${platform.key}" type="${platform.inputType||'url'}" maxlength="2000" value="${esc(whatsapp?(item.number||item.url):item.url)}" placeholder="${esc(platform.placeholder)}">${whatsapp?'<span class="help">Include country code. Show controls the footer icon and floating chat widget.</span><span id="whatsapp-status" class="help" role="status"></span>':''}</label><label class="social-toggle"><input type="checkbox" role="switch" data-social-enabled="${platform.key}" aria-label="Show ${platform.label} link" ${item.enabled?'checked':''}> Show</label></div>`;
  }).join('');
  updateWhatsAppStatus();
}
function updateWhatsAppStatus() {
  const label=$('#whatsapp-status');if(!label||!state)return;
  const item=state.settings.socialLinks?.whatsapp;
  try {
    const number=normalizeWhatsAppNumber(item?.number||item?.url||'');
    label.textContent=!number?'No number configured. The widget and footer icon remain hidden.'
      :item.enabled===false?'Show is off: the widget and footer icon are hidden. Turn it on, then publish.'
      :whatsappFingerprint(item)===publishedWhatsApp?'This WhatsApp number is saved to GitHub. The live website needs that deployment.'
      :session?.local?'WhatsApp changes update localhost automatically. Publish to update the deployed website.'
      :'Unpublished WhatsApp changes. Use Preview draft to check them, then Publish to update the website.';
  }catch(error){label.textContent=error.message;}
}
function syncSettingsFromForm() {
  for(const input of $('#settings-form').querySelectorAll('[name]'))state.settings[input.name]=input.value;
  for(const platform of SOCIAL_PLATFORMS){
    const input=$(`#social-${platform.key}`),toggle=$(`[data-social-enabled="${platform.key}"]`);
    if(!input||!toggle)continue;
    const item=state.settings.socialLinks[platform.key];
    item.enabled=toggle.checked;
    if(platform.key==='whatsapp'){item.number=input.value;item.url='';}
    else item.url=input.value;
  }
}
function editItem(kind, index = null) {
  editing = {kind,index,item:index===null?{id:crypto.randomUUID(),title:'',name:'',description:'',image:kind==='services'?'assets/icons/home-services/branding.svg':'',url:kind==='services'?'#contact':''}:structuredClone(state[kind][index])};
  const form=$('#item-form');form.reset();
  $('#editor-title').textContent=`${index===null?'Add':'Edit'} ${kind==='services'?'service':'brand'}`;
  form.elements.title.value=editing.item.title || editing.item.name || '';
  form.elements.description.value=editing.item.description || '';
  form.elements.description.required=kind==='services';
  $('#description-field').hidden=kind!=='services';
  form.elements.url.value=editing.item.url || '';
  imageField($('#item-image-field'),kind==='brands'?'Brand logo':'Service image',()=>editing.item.image,value=>editing.item.image=value);
  $('#editor-message').textContent='';$('#editor').showModal();
}
async function load({ discard = false } = {}) {
  const published=await api('content');
  state=published.data;revision=published.revision;session.publishReady=published.publishReady;
  publishedWhatsApp=whatsappFingerprint(state.settings.socialLinks?.whatsapp);
  requiresFullPublish = published.requiresFullPublish === true;
  if(requiresFullPublish) $('#full-site').checked=true;
  if(discard){clearTimeout(saveTimer);await draftQueue.catch(()=>{});await draftStore('delete');}
  else {
    try {
      const saved=await draftStore('get');
      if(saved?.data){state=validateContent(saved.data,{draft:true});revision=saved.revision;notice('Restored your unpublished draft from this device.');}
    } catch { notice('Browser draft storage is unavailable. Export your draft before leaving.','error'); }
  }
  let importedCount=0;
  if(published.workspaceBrandImport){
    try{
      const imported=published.workspaceBrandImport,key='capo-workspace-brand-import';
      if(await draftStore('get',undefined,key)!==imported.id){
        const ids=new Set(state.brands.map(item=>item.id)),images=new Set(state.brands.map(item=>item.image));
        for(const brand of imported.brands)if(!ids.has(brand.id)&&!images.has(brand.image)){state.brands.push(brand);ids.add(brand.id);images.add(brand.image);importedCount++;}
        if(state.settings.brandsHeading==='Brands we work with')state.settings.brandsHeading='Our brand partners';
        if(importedCount)await draftStore('put',{data:state,revision});
        await draftStore('put',imported.id,key);
      }
    }catch{notice('The local brand import could not be saved to this browser. Your existing draft is preserved.','error');}
  }
  renderLists();renderSettings();setBusy(false);
  queueLocalPreview();
  $('#draft-status').textContent='Ready to edit';
  if(importedCount)notice(`Imported ${importedCount} brand logos into your draft. Localhost updates automatically; publish when ready.`);
  else if(published.warning) notice(published.warning);
  else if(!session.publishReady)notice('Local preview is ready. To enable publishing, add the GitHub backend settings in admin/.env. Cloudflare setup is documented in README.md.');
}
document.addEventListener('click',event=>{
  const close=event.target.closest('[data-close]');if(close){document.getElementById(close.dataset.close).close();return;}
  const tab=event.target.closest('[data-tab]');if(tab){
    activeTab=tab.dataset.tab;
    for(const key of ['services','brands','settings']){$(`#${key}-panel`).hidden=key!==activeTab;const button=$(`[data-tab="${key}"]`);button.removeAttribute('aria-current');if(key===activeTab)button.setAttribute('aria-current','page');}
  }
  const add=event.target.closest('[data-add]');if(add)editItem(add.dataset.add);
  const action=event.target.closest('[data-action]');if(!action)return;
  const {kind,action:type}=action.dataset;const i=Number(action.dataset.index);
  if(type==='edit')return editItem(kind,i);
  if(type==='delete'){if(!confirm('Remove this item from your draft? The live site changes only when you publish.'))return;state[kind].splice(i,1);}
  else {const target=i+(type==='up'?-1:1);if(target<0||target>=state[kind].length)return;[state[kind][i],state[kind][target]]=[state[kind][target],state[kind][i]];}
  renderLists();changed();
});
$('#settings-form').addEventListener('input',event=>{if(event.target.name){state.settings[event.target.name]=event.target.value;changed();}});
$('#settings-form').addEventListener('submit',event=>event.preventDefault());
$('#social-fields').addEventListener('input',event=>{
  const {socialUrl,socialEnabled}=event.target.dataset;
  if(socialUrl==='whatsapp'){state.settings.socialLinks.whatsapp.number=event.target.value;state.settings.socialLinks.whatsapp.url='';}
  else if(socialUrl)state.settings.socialLinks[socialUrl].url=event.target.value;
  else if(socialEnabled)state.settings.socialLinks[socialEnabled].enabled=event.target.checked;
  else return;
  changed();
});
$('#item-form').addEventListener('submit',event=>{
  event.preventDefault();const form=event.currentTarget;const item=editing.item;
  item[editing.kind==='services'?'title':'name']=form.elements.title.value.trim();
  item.description=form.elements.description.value.trim();item.url=form.elements.url.value.trim();
  try {
    const next=structuredClone(state);
    if(editing.index===null)next[editing.kind].push(item);else next[editing.kind][editing.index]=item;
    state=validateContent(next,{draft:true});renderLists();changed();$('#editor').close();
  } catch(error){$('#editor-message').textContent=error.message;}
});
$('#preview').addEventListener('click',async()=>{
  try {syncSettingsFromForm();state=validateContent(state,{draft:true});changed();const result=await api('preview',{data:state});$('#preview-frame').srcdoc=result.html;$('#preview-dialog').showModal();}
  catch(error){notice(error.message,'error');}
});
$('#publish').addEventListener('click',async()=>{
  if(busy)return;
  try {
    syncSettingsFromForm();state=validateContent(state,{draft:true});
    clearTimeout(localPreviewTimer);++localPreviewVersion;
    setBusy(true);clearTimeout(saveTimer);
    await draftQueue.catch(()=>{});await draftStore('put',{data:state,revision});
    setBusy(true,'Preparing files…');
    const plan=await api('publish/plan',{data:state,revision,fullSite:$('#full-site').checked});
    if($('#full-site').checked)notice(`Preparing a fresh export of ${plan.totalFiles} static files. ${plan.deletedFiles} old files inside capocreative/ will be removed. Other folders are preserved.`);
    let uploaded=0;
    for(let i=0;i<plan.files.length;i+=3){
      const paths=plan.files.slice(i,i+3).map(file=>file.path);
      setBusy(true,`Uploading ${uploaded}/${plan.files.length}…`);
      $('#draft-status').textContent=`Publishing ${paths[0]} (${plan.skippedFiles} unchanged files skipped)`;
      const uploads=Object.fromEntries(paths.filter(path=>plan.uploads[path]).map(path=>[path,plan.uploads[path]]));
      await api('publish/upload',{token:plan.token,paths,uploads});uploaded+=paths.length;
    }
    setBusy(true,'Committing files…');
    const result=await api('publish/commit',{token:plan.token});
    state=result.data;revision=result.revision;
    publishedWhatsApp=whatsappFingerprint(state.settings.socialLinks?.whatsapp);
    requiresFullPublish=false;
    await draftStore('delete');renderLists();renderSettings();
    $('#draft-status').textContent='Saved to GitHub';notice(result.message,'success',result.commitUrl);
  }catch(error){notice(error.message,'error');}
  finally{setBusy(false);}
});
$('#reset-changes').addEventListener('click',async()=>{
  if(busy || !state)return;
  if(!confirm('Reset all unpublished changes? This restores the latest published content and removes the saved draft from this device.'))return;
  setBusy(true,'Resetting…');
  clearTimeout(saveTimer);
  clearTimeout(localPreviewTimer);
  ++localPreviewVersion;
  try{
    // Drain earlier saves/previews before restoring, so a pending edit cannot
    // overwrite the reset or recreate the discarded draft afterwards.
    await draftQueue.catch(()=>{});
    await localPreviewQueue.catch(()=>{});
    const published=await api('content');
    const restored=validateContent(published.data);
    if(session.local)await api('local-preview',{data:restored});
    await draftStore('delete');
    state=restored;revision=published.revision;
    session.publishReady=published.publishReady;
    requiresFullPublish=published.requiresFullPublish===true;
    if(requiresFullPublish)$('#full-site').checked=true;
    publishedWhatsApp=whatsappFingerprint(state.settings.socialLinks?.whatsapp);
    editing=undefined;
    $('#preview-frame').srcdoc='';
    renderLists();renderSettings();
    $('#draft-status').textContent='Changes reset';
    notice(published.revision ? 'Unpublished changes reset. Restored the latest published content.' : 'Unpublished changes reset. Restored the starting content.','success');
  }catch(error){
    // Keep the current edits recoverable if fetching or restoring fails.
    changed();
    notice(`Could not reset changes: ${error.message}`,'error');
  }finally{setBusy(false);}
});
$('#export').addEventListener('click',()=>{
  const url=URL.createObjectURL(new Blob([JSON.stringify({data:state,revision},null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='capo-draft.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
$('#login-form').addEventListener('submit',async event=>{
  event.preventDefault();$('#login-message').textContent='Signing in…';
  try{await api('login',{password:event.target.elements.password.value});event.target.reset();await init();}catch(error){$('#login-message').textContent=error.message;}
});
$('#logout').addEventListener('click',async()=>{
  try{await api('logout',{});location.reload();}catch(error){notice(error.message,'error');}
});
async function init() {
  $('#preview').disabled=true;
  $('#publish').disabled=true;
  try {
    session=await api('session');
    $('#login').hidden=session.authenticated;$('#studio').hidden=!session.authenticated;
    if(!session.authenticated)return;
    $('#repository').textContent=`${session.repository} · ${session.branch}`;
    $('#logout').hidden=session.local;
    for(const link of document.querySelectorAll('[data-public-site]')) { link.href=session.publicSiteUrl || '#';link.hidden=!session.publicSiteUrl; }
  }catch(error){$('#studio').hidden=true;$('#login').hidden=false;$('#login-message').textContent=error.message;return;}
  try {
    await load();
  }catch(error){
    // Content/GitHub errors do not invalidate an authenticated admin session.
    if(error.status===401)return;
    $('#draft-status').textContent='Could not load content';
    notice(error.message,'error');
  }
}
init();
