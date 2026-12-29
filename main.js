import {mountWorkflowGuide} from './workflow-guide.js?v=1';
import {mountMarketing} from './marketing-ui.js?v=1';
import {mountCompanyProfile} from './company-profile-ui.js?v=1';
import {mountAccountProfile} from './account-profile.js?v=1';
import {mountPartners} from './partners-ui.js?v=2';
import {mountMultiFlow} from './multi-flow-ui.js?v=5-lab';
import {mountOverview} from './overview.js?v=3';
import {mountWorkAnalytics} from './work-analytics.js?v=8';
import {mountGallery} from './gallery.js?v=9';
import {mountWorkOperations} from './work-operations.js?v=15-lab';
import {buildPhotoPanel,createByteaAdapter,isCanonicalSynthetic} from './photos-bytea.js?v=8';
import {leadSearchParams,paging} from './lead-search.js?v=8';
import {createRenderGate} from './session-render-gate.js?v=7';
import {connectProfiles} from './profile.js?v=8';
import {archiveFilter} from './cards.js?v=7';
import {mountProtectedPricing} from './work-pricing.js?v=12';
import {mountWebsiteIntake} from './website-intake.js?v=2';
import {renderLeadCards} from './lead-card-ui.js?v=3';
import {protectedPricing} from './tariffs-api.js?v=7';
import {config} from './config.js';import {CrmClient,services,statuses} from './api.js?v=10';import {enhanceSelect,resetPicker} from './picker.js?v=7';import {recordFacts} from './records.js?v=5';
let sessionStore;try{sessionStore=window.sessionStorage}catch{}
const $=id=>document.getElementById(id),crm=new CrmClient(config,undefined,sessionStore),msg=t=>{const login=$('dashboard').hidden;$('loginMessage').textContent=login?t:'';$('message').textContent=login?'':t};let records=[],pendingId=null,view='overview';
let workflow=null;
let priceMount=null,initialLead=null,auxMount=null,photoPanels=[],offset=0,pageInfo=null,query={text:'',from:'',to:''};const renderGate=createRenderGate(()=>crm.token,()=>view);
function disposePhotos(){for(const panel of photoPanels)panel.dispose();photoPanels=[]}
function disposeAux(){auxMount?.dispose();auxMount=null;disposePhotos();resetPicker()}
function disposePrice(){priceMount?.dispose();priceMount=null;resetPicker()}
function scopedCrm(active){return {request:(...args)=>{if(!active())return Promise.reject(Error('Раздел закрыт'));return crm.request(...args)},photoBlob:(...args)=>{if(!active())return Promise.reject(Error('Раздел закрыт'));return crm.photoBlob(...args)}}}
function scopedError(active){return e=>{if(!crm.token&&!$('dashboard').hidden){reset();return}if(!active())return;msg(e.message);if(!crm.token||e.status===403)reset()}}

const profiles=connectProfiles(document,{onChange:mode=>{renderGate.invalidate();if(mode==='training'){disposePrice();disposeAux();showPanel('overview');records=[];$('leads').replaceChildren();$('customers').replaceChildren();$('activity').replaceChildren()}else if(crm.token){refresh().catch(e=>{msg(e.message);if(!crm.token)reset()})}}});
const option=(select,value,text)=>{const o=document.createElement('option');o.value=value;o.textContent=text;select.append(o)};
for(const [v,t] of Object.entries(services))option($('services'),v,t);for(const [v,t] of Object.entries(statuses))option($('filter'),v,t);
enhanceSelect($('services'),'Выберите услугу','service');enhanceSelect($('filter'),'Фильтр статуса','status');enhanceSelect($('archiveFilter'),'Архив','status');
function reset(){websiteIntake.reset();renderGate.invalidate();disposePrice();disposeAux();offset=0;pageInfo=null;query={text:'',from:'',to:''};$('leadSearchForm').reset();$('leadPage').textContent='';$('prevLeads').disabled=$('nextLeads').disabled=true;profiles.reset();for(const d of document.querySelectorAll('dialog[open]'))d.close();crm.clear();records=[];$('archiveFilter').value='active';$('archiveFilter').dispatchEvent(new Event('change'));pendingId=null;view='overview';$('customers').replaceChildren();$('activity').replaceChildren();showPanel('overview');$('dashboard').hidden=true;$('login').hidden=false;$('leads').replaceChildren();$('loginForm').reset();}
async function busy(button,fn){button.disabled=true;try{await fn()}catch(e){msg(e.message);if(!crm.token&&!$('dashboard').hidden)reset()}finally{button.disabled=false}}
function render(){
 disposePhotos();const active=renderGate.capture();
 const visible=archiveFilter(records,$('archiveFilter').value).filter(r=>!$('filter').value||r.status===$('filter').value);
 const onSaved=async()=>{await refresh();msg('Заявка обновлена')},onError=e=>{msg(e.message);if(!crm.token)reset()};
 renderLeadCards({root:$('leads'),visible,active,services,statuses,crm,enhanceSelect,onSaved,onError,
  api:protectedPricing(scopedCrm(active)),
  onQuote:r=>{initialLead=r;showPanel(r.quote_summary?.kind==='single'?'pricing':'finance');refresh().catch(e=>msg(e.message))},
  onUpdate:(b,r,status,note)=>busy(b,async()=>{await crm.update(r.request_id,status,note,r.updated_at);await onSaved()}),
  photoPanel:r=>{if(!isCanonicalSynthetic(r))return null;const p=buildPhotoPanel({record:r,adapter:createByteaAdapter(scopedCrm(active)),onError:scopedError(active)});photoPanels.push(p);return p}
 }).catch(e=>{if(active())onError(e)});
}
async function refresh(){if(view==='leads'){renderGate.invalidate();disposePhotos()}const active=renderGate.capture();if(!active())return;if(view==='pricing'){if(!priceMount&&crm.token)priceMount=mountProtectedPricing({root:$('pricingPanel'),crm,getLeads:()=>crm.list(),initialLead,enhanceSelect,onOpenOperations:()=>{showPanel('operations');refresh().catch(e=>msg(e.message))},onError:e=>{msg(e.message);if(!crm.token||e.status===403)reset()}});initialLead=null;return}if(view==='partners'){if(!auxMount)auxMount=mountPartners({root:$('partnersPanel'),crm:scopedCrm(active),onError:scopedError(active)});return}if(view==='finance'){if(!auxMount){const current=await protectedPricing(scopedCrm(active)).current();if(!active()||auxMount)return;if(!current.catalogue){$('financePanel').replaceChildren(txt('p','Сначала загрузите прайс.'));return}auxMount=mountMultiFlow({root:$('financePanel'),crm:scopedCrm(active),catalogue:current.catalogue,version:current.version,getLeads:()=>active()?crm.list():Promise.reject(Error('Раздел закрыт')),initialLead,onOpenOperations:()=>{showPanel('operations');refresh().catch(e=>msg(e.message))},onError:scopedError(active)});initialLead=null}return}if(['overview','analytics','gallery','operations'].includes(view)){if(!auxMount){const common={crm:scopedCrm(active),onError:scopedError(active),enhanceSelect};if(view==='overview')auxMount=mountOverview({...common,root:$('overviewPanel'),onOpen:next=>{showPanel(next);refresh().catch(e=>msg(e.message))}});if(view==='analytics')auxMount=mountWorkAnalytics({...common,root:$('analyticsContent')});if(view==='gallery')auxMount=mountGallery({...common,root:$('galleryPanel')});if(view==='operations')auxMount=mountWorkOperations({...common,root:$('operationsPanel'),getLeads:()=>{if(!active())return Promise.reject(Error('Раздел закрыт'));return crm.list()}})}return}if(view==='customers'){await renderCustomers();return}if(view==='activity'){await renderActivity();return}let data=await crm.request('/rest/v1/rpc/crm_leads_search','POST',leadSearchParams({...query,status:$('filter').value,archive:$('archiveFilter').value,offset,limit:30}));if(!active())return;if(!Array.isArray(data.rows))throw Error('Ошибка списка заявок');if(offset>0&&!data.rows.length){offset=Math.max(0,offset-30);return refresh()}pageInfo=paging(data);$('leadPage').textContent=pageInfo.text;$('prevLeads').disabled=!pageInfo.prev;$('nextLeads').disabled=!pageInfo.next;let next=data.rows;if(next.length){const sums=await crm.request('/rest/v1/rpc/crm_multi_flow','POST',{p_action:'lead_summaries',p:{ids:next.map(x=>x.request_id)}});if(!active())return;const m=new Map(sums.map(x=>[x.request_id,x]));next=next.map(x=>({...x,quote_summary:m.get(x.request_id)??null}))}records=next;render()}
const names={LEAD_CREATED:'Создана заявка',STATUS_CHANGED:'Изменён статус',NOTE_CHANGED:'Изменён комментарий',LEAD_EDITED:'Изменена карточка',LEAD_ARCHIVED:'В архиве',LEAD_RESTORED:'Восстановлена',LEAD_SYNTHETIC_VERIFIED:'Проверены учебные данные',LEAD_PURGED:'Удалена ошибочная заявка'};
function showPanel(next){if(view!==next){renderGate.invalidate();disposeAux();}if(view==='pricing'&&next!=='pricing')disposePrice();view=next;for(const [v,tab,panel] of [['overview','tabOverview','overviewPanel'],['leads','tabLeads','leadPanel'],['customers','tabCustomers','customerPanel'],['activity','tabActivity','activityPanel'],['pricing','tabPricing','pricingPanel'],['finance','tabFinance','financePanel'],['partners','tabPartners','partnersPanel'],['analytics','tabAnalytics','analyticsPanel'],['operations','tabOperations','operationsPanel'],['gallery','tabGallery','galleryPanel']]){$(tab).setAttribute('aria-pressed',String(v===view));$(panel).hidden=v!==view}workflow?.syncView(view);$('workspaceSettings').open=false}
function txt(tag,value){const el=document.createElement(tag);el.textContent=value;return el}
function date(value){return new Date(value).toLocaleString('ru-RU')}
async function renderCustomers(){const active=renderGate.capture();const rows=await crm.customers();if(!active())return;const root=$('customers');root.replaceChildren();if(!rows.length)root.append(txt('p','Пока нет клиентов'));for(const r of rows){const c=document.createElement('article');c.className='customer';const b=txt('button','История обращений');b.className='secondary';const h=document.createElement('ul');h.className='history';h.hidden=true;b.onclick=()=>busy(b,async()=>{if(!h.hidden){h.hidden=true;b.textContent='История обращений';return}const active=renderGate.capture();const history=await crm.history(r.phone);if(!active()||!h.isConnected)return;h.replaceChildren(...history.map(item=>{const li=document.createElement('li');li.className='history-record';const title=txt('strong',(new Map(recordFacts(item,services,statuses)).get('Услуга'))+(item.archived_at?' · В архиве':''));const dl=document.createElement('dl');dl.className='record-facts';for(const [label,value] of recordFacts(item,services,statuses).filter(([k])=>k!=='Телефон'&&k!=='Услуга'))dl.append(txt('dt',label),txt('dd',value));li.append(title,dl);return li}));if(!history.length)h.append(txt('li','Нет обращений'));h.hidden=false;b.textContent='Скрыть историю'});c.append(txt('h3','Клиент: '+(r.client_name||'Имя не указано')),txt('p','Телефон: '+r.phone),txt('p','Последнее обращение: '+date(r.last_contact_at)),b,h);root.append(c)}}
async function renderActivity(){const active=renderGate.capture();const rows=await crm.activity();if(!active())return;const root=$('activity');root.replaceChildren();if(!rows.length)root.append(txt('p','Событий пока нет'));for(const r of rows){const c=document.createElement('article');c.className='event';c.append(txt('h3',names[r.action]??r.action),txt('p',r.actor_name+' · '+date(r.occurred_at)+(r.from_status?' · '+statuses[r.from_status]+' → '+statuses[r.to_status]:r.to_status?' · '+statuses[r.to_status]:'')),txt('p','Заявка '+r.request_id.slice(0,8)));root.append(c)}}
for(const [v,t] of [['overview','tabOverview'],['leads','tabLeads'],['customers','tabCustomers'],['activity','tabActivity'],['pricing','tabPricing'],['finance','tabFinance'],['partners','tabPartners'],['analytics','tabAnalytics'],['operations','tabOperations'],['gallery','tabGallery']])$(t).onclick=e=>busy(e.currentTarget,async()=>{showPanel(v);await refresh();msg('')});

$('checkLoginConnection').onclick=e=>{msg('Проверяем связь с сервером…');busy(e.currentTarget,async()=>{await crm.request('/auth/v1/settings','GET',undefined,undefined,false);msg('Связь с сервером есть. Попробуйте войти.')})};
$('showLoginPassword').onchange=e=>{$('loginForm').elements.password.type=e.currentTarget.checked?'text':'password'};
$('loginForm').onsubmit=e=>{e.preventDefault();const f=e.currentTarget,button=f.querySelector('button'),data=new FormData(f);if(button.disabled)return;const email=String(data.get('email')??'').trim().toLowerCase(),password=String(data.get('password')??'');if(!/^\S+@\S+\.\S+$/.test(email)||!password){msg('Введите корректную электронную почту и пароль.');return}msg('Проверяем вход…');busy(button,async()=>{try{await crm.signIn(email,password,data.get('remember')==='on');f.elements.password.value='';$('showLoginPassword').checked=false;f.elements.password.type='password';$('login').hidden=true;$('dashboard').hidden=false;await refresh();$('retrySession').hidden=true;msg('Вход подтверждён'+(data.get('remember')==='on'?(crm.sessionSaved?' · сессия сохранена для обновления':' · браузер не разрешил сохранить сессию'):'') )}catch(err){if(err.status===400){f.elements.password.value='';}throw err;}})};
$('refresh').onclick=e=>busy(e.currentTarget,async()=>{await refresh();msg('Список обновлён')});const runSearch=()=>{offset=0;refresh().catch(e=>{msg(e.message);if(!crm.token||e.status===403)reset()})};
$('filter').onchange=()=>{if(crm.token&&!$('dashboard').hidden)runSearch()};$('archiveFilter').onchange=$('filter').onchange;
$('leadSearchForm').onsubmit=e=>{e.preventDefault();query={text:$('leadSearch').value,from:$('leadFrom').value,to:$('leadTo').value};runSearch()};
$('prevLeads').onclick=async()=>{if(pageInfo?.prev){offset=pageInfo.prevOffset;$('prevLeads').disabled=$('nextLeads').disabled=true;try{await refresh()}catch(e){msg(e.message);if(!crm.token||e.status===403)reset();else{$('prevLeads').disabled=!pageInfo.prev;$('nextLeads').disabled=!pageInfo.next}}}};
$('nextLeads').onclick=async()=>{if(pageInfo?.next){offset=pageInfo.nextOffset;$('prevLeads').disabled=$('nextLeads').disabled=true;try{await refresh()}catch(e){msg(e.message);if(!crm.token||e.status===403)reset();else{$('prevLeads').disabled=!pageInfo.prev;$('nextLeads').disabled=!pageInfo.next}}}};
$('logout').onclick=e=>busy(e.currentTarget,async()=>{renderGate.invalidate();disposePrice();disposeAux();profiles.reset();$('dashboard').hidden=true;records=[];$('leads').replaceChildren();$('customers').replaceChildren();$('activity').replaceChildren();try{await crm.signOut()}finally{reset();msg('Вы вышли')}});
$('newLead').onclick=()=>{const d=$('manualLead');d.open=true;d.scrollIntoView({block:'start'});$('leadForm').elements.client_name.focus({preventScroll:true})};
$('leadForm').onsubmit=e=>{e.preventDefault();const f=e.currentTarget,data=Object.fromEntries(new FormData(f));data.consent=data.consent==='on';pendingId??=crypto.randomUUID();data.request_id=pendingId;busy(f.querySelector('button'),async()=>{await crm.create(data);pendingId=null;f.reset();await refresh();msg('Тестовая заявка сохранена и прочитана из базы')})};
let restoring=false;async function restoreSession(){if(restoring||!$('dashboard').hidden)return;restoring=true;const button=$('loginForm').querySelector('button'),retry=$('retrySession');button.disabled=retry.disabled=true;try{if(await crm.restore()){$('login').hidden=true;$('dashboard').hidden=false;retry.hidden=true;await refresh();msg('Вход восстановлен')}else if(crm.restoreReason==='network'){retry.hidden=false;msg('Нет связи для проверки сохранённой сессии. Попробуйте восстановить вход после подключения.')}else if(crm.restoreReason==='expired'){retry.hidden=true;msg('Сессия истекла или доступ изменён. Войдите снова.')}else if(crm.restoreReason==='storage'){retry.hidden=true;msg('Браузер не разрешил восстановить сессию. Войдите снова.')}}catch(e){msg(e.message);if(!crm.token)reset()}finally{button.disabled=retry.disabled=false;restoring=false}}
const websiteIntake=mountWebsiteIntake({root:$('leadPanel'),login:$('login'),create:p=>crm.create(p),session:()=>crm.token,onSaved:async row=>{
 offset=0;query={text:'',from:'',to:''};$('leadSearchForm').reset();$('filter').value='';$('archiveFilter').value='active';showPanel('leads');await refresh();msg('Тестовая заявка с сайта сохранена');
},onQuote:row=>{initialLead=row;showPanel('finance');refresh().catch(e=>msg(e.message))},onError:e=>{msg(e.message);if(!crm.token)reset()}});
workflow=mountWorkflowGuide({root:$('workflowGuide'),onNavigate:stage=>{
 if(!crm.token||$('dashboard').hidden||$('workPanel').hidden)return;
 showPanel(stage.view);
 refresh().then(async()=>{if(stage.view==='operations'&&workflow.current===stage.id&&view===stage.view)await auxMount?.openOrders?.();if(workflow.current!==stage.id||view!==stage.view||$('workPanel').hidden)return;const target=stage.anchor&&$(stage.anchor);if(target){target.scrollIntoView({block:'start'});target.tabIndex=-1;target.focus({preventScroll:true})}}).catch(e=>{msg(e.message);if(!crm.token||e.status===403)reset()});
}});
$('retrySession').onclick=restoreSession;window.addEventListener('online',()=>{if(!$('retrySession').hidden)restoreSession()});restoreSession();

const workspaceLayout=$('workspaceLayout'),workspaceToggle=$('workspaceNavToggle');
function setNavCollapsed(value){workspaceLayout.classList.toggle('nav-collapsed',value);workspaceToggle.setAttribute('aria-expanded',String(!value));const title=value?'Развернуть меню':'Свернуть меню';workspaceToggle.setAttribute('aria-label',title);workspaceToggle.title=title;workspaceToggle.querySelector('.nav-label').textContent=title}
try{setNavCollapsed(localStorage.getItem('indetailing.crm.nav.collapsed')==='true')}catch{}
workspaceToggle.onclick=()=>{const value=!workspaceLayout.classList.contains('nav-collapsed');setNavCollapsed(value);try{localStorage.setItem('indetailing.crm.nav.collapsed',String(value))}catch{}};
for(const b of document.querySelectorAll('#workspaceNav button:not(#workspaceNavToggle), #workspaceSettings button[id^=tab]')){const name=b.querySelector('.nav-label').textContent;b.setAttribute('aria-label',name);b.title=name}

$('workspaceLogout').onclick=()=>$('logout').click();
mountAccountProfile({button:$('accountProfile'),crm,onExit:message=>{reset();msg(message)}});
mountCompanyProfile({button:$('companyProfile'),crm,enabled:()=>!$('workPanel').hidden&&!$('dashboard').hidden});





mountMarketing({button:$('marketingReport'),crm,enabled:()=>!$('workPanel').hidden&&!$('dashboard').hidden});

for(const id of ['companyProfile','accountProfile','marketingReport'])$(id).addEventListener('click',()=>{$('workspaceSettings').open=false});
