import {readWebsiteDraft,makeWebsiteLead,websiteChoices} from './website-intake-contract.js?v=1';
function text(tag,value){const n=document.createElement(tag);n.textContent=value;return n}
export function mountWebsiteIntake({root,login,create,onSaved,onQuote,quotePreview,session,onError}){
 let draft=null,saved=null;const box=document.createElement('section'),hint=text('p','Тестовая заявка с сайта ожидает подтверждения после входа.');box.hidden=true;root.prepend(box);hint.hidden=true;login.prepend(hint);
 try{draft=readWebsiteDraft(location.hash)}catch(e){hint.textContent=e.message;hint.hidden=false;return {reset(){}}}
 if(!draft)return {reset(){}};
 const p=makeWebsiteLead(draft),kind=websiteChoices[draft.kind],receipt=text('p',''),save=text('button','Сохранить тестовую заявку с сайта'),cancel=text('button','Отменить тестовую заявку'),quote=text('button','Открыть расчёт по рабочему прайсу');
 [save,cancel,quote].forEach(b=>{b.type='button';b.className='secondary'});quote.hidden=true;receipt.setAttribute('role','status');
 const description=text('p',kind.label+' · '+p.material+' · '+p.client_name+' · '+p.phone);
 const area=p.length_cm!==null?text('p','Габариты: '+p.length_cm+' × '+p.width_cm+' см · площадь '+(p.length_cm*p.width_cm/10000).toLocaleString('ru-RU',{maximumFractionDigits:6})+' м²'):text('p','Габариты не указаны. Объём уточняется в смете.');
 const removeHash=()=>{if(location.hash.startsWith('#lab-intake='))history.replaceState(null,'',location.pathname+location.search)};
 box.append(text('h2','Заявка с сайта · LAB'),description,area,save,cancel,quote,receipt);box.hidden=false;hint.hidden=false;
 save.onclick=async()=>{const token=session();if(!token||saved)return;save.disabled=cancel.disabled=true;
  try{const row=await create(p);if(session()!==token)return;
   saved=row;removeHash();save.hidden=cancel.hidden=true;quote.hidden=false;receipt.textContent='Заявка сохранена и прочитана из тестовой базы. ID: '+row.request_id;hint.hidden=true;
   try{await onSaved(row)}catch(e){if(session()===token)receipt.textContent+=' · Обновите список заявок: '+e.message;} if(session()!==token)return;
   try{const q=await quotePreview(row,token);if(session()===token&&q)receipt.textContent+=' · '+q}catch(e){if(session()===token)receipt.textContent+=' · Предварительный расчёт пока недоступен: '+e.message;}
  }catch(e){if(session()===token){receipt.textContent=e.message;onError(e)}}
  finally{save.disabled=cancel.disabled=false}
 };
 cancel.onclick=()=>{removeHash();box.hidden=hint.hidden=true;draft=null};
 quote.onclick=()=>{if(saved&&session())onQuote(saved)};
 return {reset(){if(saved){box.hidden=true;saved=null}if(draft&&!saved&&location.hash.startsWith('#lab-intake=')){box.hidden=false;hint.hidden=false}}};
}
