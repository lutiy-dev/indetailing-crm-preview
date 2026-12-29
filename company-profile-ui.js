const fields=[
 ['brand','Название бренда','text'],['legalName','Юридическое наименование','text'],['legalType','Организационная форма','select'],['inn','ИНН','text'],['ogrn','ОГРН / ОГРНИП','text'],['kpp','КПП (для ООО)','text'],['legalAddress','Юридический адрес','text'],['publicAddress','Адрес для клиентов','text'],['phone','Телефон (+7...)','tel'],['email','Рабочая почта','email'],['hours','Режим работы','text'],['mapUrl','Ссылка на карту (необязательно, Яндекс / 2ГИС)','url'],['bankName','Банк (только документы)','text'],['bankAccount','Расчётный счёт (только документы)','text'],['bik','БИК (только документы)','text']
];
export function companyProfileApi(crm){return (action,p={})=>crm.request('/rest/v1/rpc/crm_company_profile_flow','POST',{p_action:action,p})}
const labels={STALE_PROFILE:'Данные изменились в другой вкладке. Закройте и откройте профиль снова.',INVALID_MAP:'Укажите обычную HTTPS-ссылку на Яндекс Карты или 2ГИС без параметров.',MISSING_COMPANY_FIELDS:'Заполните название, адреса и режим работы.',INVALID_LEGAL_FORMAT:'Проверьте форму компании, ИНН, ОГРН и КПП.',INVALID_CONTACT_FORMAT:'Проверьте телефон в международном формате и рабочую почту.',INVALID_BANK_FORMAT:'Заполните все банковские поля или оставьте их пустыми.',INVALID_PROFILE_FIELD:'Проверьте длину и формат полей.'};
export const profileError=e=>Object.entries(labels).find(([key])=>String(e?.message??e).includes(key))?.[1]??'Не удалось выполнить действие. Проверьте соединение и права.';
export function mountCompanyProfile({button,crm,enabled=()=>true}){
 const E=(tag,text)=>{const d=document.createElement(tag);if(text!=null)d.textContent=text;return d};
 const call=companyProfileApi(crm),dialog=E('dialog'),title=E('h2','Настройки компании');
 title.id='companyProfileTitle';dialog.className='account-profile-dialog';dialog.setAttribute('aria-labelledby',title.id);
 Object.assign(dialog.style,{width:'min(94vw,680px)',maxHeight:'88vh',overflow:'auto'});
 const hint=E('p','Черновик не меняет сайт и документы. После публикации старые документы сохранят прежние реквизиты. Банк, счёт и БИК не видны посетителям сайта.');
 const form=E('form'),status=E('p'),controls={};status.setAttribute('role','status');
 const grid=E('div');Object.assign(grid.style,{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(230px,100%),1fr))',gap:'8px'});
 for(const [key,label,type] of fields){const l=E('label',label),i=E(type==='select'?'select':'input');i.name=key;i.autocomplete='off';if(type==='select'){for(const [v,t] of [['','Выберите'],['ooo','ООО'],['ip','ИП']]){const o=E('option',t);o.value=v;i.append(o)}}else i.type=type;i.maxLength=key==='mapUrl'?500:250;l.append(i);grid.append(l);controls[key]=i}
 const row=E('div');row.className='toolbar';const save=E('button','Сохранить черновик'),publish=E('button','Опубликовать на сайте и в новых документах'),cancel=E('button','Закрыть');save.type=publish.type=cancel.type='button';save.className='primary';publish.className=cancel.className='secondary';row.append(save,publish,cancel);
 form.append(grid,status,row);dialog.append(title,hint,form);document.body.append(dialog);
 let generation=0,revision=null,published=null,dirty=false,busy=false;
 const active=g=>g===generation&&dialog.open&&!!crm.token&&enabled();
 const draw=()=>{for(const i of Object.values(controls))i.disabled=busy||revision===null;save.disabled=busy||revision===null||!dirty;publish.disabled=busy||revision===null||revision===0||dirty||published===revision;cancel.disabled=busy};
 function clear(){generation++;revision=published=null;dirty=busy=false;for(const i of Object.values(controls))i.value='';status.textContent='';draw()}
 function load(r){revision=r.revision;published=r.published_revision;for(const [k,i] of Object.entries(controls))i.value=r.details?.[k]??'';dirty=false;status.textContent=published===revision?'Опубликована текущая версия.':published===null?'Публичный профиль ещё не опубликован.':'Есть неопубликованный черновик.'}
 function dialogClose(){if(dialog.open)dialog.close();clear()}
 button.onclick=async()=>{if(!crm.token||!enabled()||dialog.open)return;clear();dialog.showModal();const g=generation;busy=true;draw();status.textContent='Загружаем настройки…';try{const r=await call('get');if(active(g))load(r)}catch(e){if(active(g))status.textContent=profileError(e)}finally{if(active(g)){busy=false;draw()}}};
 form.onsubmit=e=>e.preventDefault();form.addEventListener('input',()=>{dirty=true;status.textContent='Есть несохранённые изменения.';draw()});
 save.onclick=async()=>{if(save.disabled||!crm.token||!enabled())return;const g=generation;busy=true;draw();try{const details=Object.fromEntries(Object.entries(controls).map(([k,i])=>[k,i.value.trim()]));const r=await call('save',{expected_revision:revision,details});if(active(g)){load(r);status.textContent='Черновик сохранён. Сайт не изменён.'}}catch(e){if(active(g))status.textContent=profileError(e)}finally{if(active(g)){busy=false;draw()}}};
 publish.onclick=async()=>{if(publish.disabled||!crm.token||!enabled())return;if(!window.confirm('Опубликовать название, юридическое наименование, ИНН, ОГРН/ОГРНИП, КПП, юридический и клиентский адрес, телефон, почту, график и ссылку на карту? Банковские поля останутся закрыты. Новые документы будут использовать эту версию.'))return;const g=generation;busy=true;draw();try{const r=await call('publish',{expected_revision:revision});if(active(g)){load(r);status.textContent='Версия '+r.published_version+' опубликована.'}}catch(e){if(active(g))status.textContent=profileError(e)}finally{if(active(g)){busy=false;draw()}}};
 cancel.onclick=()=>{if(!busy)dialogClose()};dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});dialog.addEventListener('close',clear);
 return {close:dialogClose};
}
