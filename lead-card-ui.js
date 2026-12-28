import {paymentBadge} from './payments-ui.js?v=1';
import {recordFacts,previewLeadPrice} from './records.js?v=5';
import {suggestWebsiteTariff} from './website-intake-contract.js?v=1';
import {buildCardActions} from './cards.js?v=7';
import {buildPurgeActions} from './cards-purge.js?v=7';
const txt=(tag,value)=>{const el=document.createElement(tag);el.textContent=value;return el};
const date=value=>new Date(value).toLocaleString('ru-RU');
const option=(select,value,text)=>{const o=document.createElement('option');o.value=value;o.textContent=text;select.append(o)};
const currency=n=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:2}).format(n);
export function renderLeadCards({root,visible,active,services,statuses,crm,enhanceSelect,onSaved,onError,onQuote,onUpdate,photoPanel,api}){
 const previews=[];root.replaceChildren();
 if(!visible.length){root.append(txt('p','Нет заявок'));return}
 for(const r of visible){
  const card=txt('article','');card.className='lead lead-card';
  const baseFacts=recordFacts(r,services,statuses),facts=new Map(baseFacts);
  const site=suggestWebsiteTariff({...r,archived_at:null});
  const header=txt('div','');header.className='lead-card-header';
  const title=txt('div','');title.className='lead-title';
  const status=txt('span',r.archived_at?'В архиве':r.status==='NEW'?'Новая заявка':statuses[r.status]??r.status);status.className='lead-status';status.dataset.status=r.archived_at?'ARCHIVED':r.status;
  const meta=txt('p',(site?'Источник: сайт · ':'Источник не указан · ')+date(r.created_at));meta.className='lead-meta';
  title.append(status,txt('h2',facts.get('Услуга')),meta);
  const menu=txt('details','');menu.className='lead-menu';const menuSummary=txt('summary','⋯');menuSummary.setAttribute('aria-label','Действия с заявкой');menu.append(menuSummary);
  const menuContents=txt('div','');menuContents.className='lead-menu-content';menuContents.append(buildCardActions({crm,record:r,services,enhanceSelect,onSaved,onError}),buildPurgeActions({crm,record:r,onSaved,onError}));menu.append(menuContents);
  header.append(title,menu);card.append(header,txt('h3',r.client_name||'Имя не указано'));
  const info=txt('dl','');info.className='record-facts';
  for(const [label,value] of baseFacts.filter(([k])=>['Телефон','Материал','Габариты','Площадь'].includes(k)))info.append(txt('dt',label==='Материал'?'Объект / материал':label),txt('dd',value));
  card.append(info);
  if(r.archived_at){card.append(txt('p','Стоимость: '+(r.quote_summary?.gross!=null?currency(r.quote_summary.gross)+' · смета v'+r.quote_summary.version+(r.quote_summary.stale?' · требует пересчёта':''):'По смете')),txt('p','В архиве · '+date(r.archived_at)+' · '+(r.archive_reason??'')));}
  else{
   const price=txt('div','');price.className='lead-price';price.append(txt('small','Стоимость работ'));
   const amount=txt('strong','По смете'),label=txt('span','Нужно уточнить'),note=txt('p','Предварительный расчёт не отправляется клиенту.');
   label.className='lead-price-badge';label.setAttribute('role','status');
   const quote=txt('button','Рассчитать смету');quote.type='button';quote.onclick=()=>onQuote(r);
   price.append(amount,label,note,quote);card.append(price);if(r.quote_summary?.payment_status)price.append(paymentBadge(r.quote_summary.payment_status));
   if(r.quote_summary?.order_state){const labels={DRAFT:'Черновик заказа',AVAILABLE:'Ожидает бригаду',RESERVED:'Зарезервирован',ASSIGNED:'Бригада назначена',IN_PROGRESS:'Выполняется',REPORT:'Ожидает приёмки',COMPLETE:'Работы завершены',CANCELLED:'Заказ отменён'},finance={OPEN:'финансы открыты',BALANCE_DUE:'есть остаток расчётов',SETTLED:'расчёты закрыты'};card.append(txt('p','Заказ: '+(labels[r.quote_summary.order_state]??r.quote_summary.order_state)+(finance[r.quote_summary.financial_state]?' · '+finance[r.quote_summary.financial_state]:'')));}
   if(r.quote_summary?.gross!=null){
    amount.textContent=currency(r.quote_summary.gross);
    label.textContent=r.quote_summary.stale?'Требует пересчёта':'Смета зафиксирована';
    note.textContent='Сохранённая версия '+r.quote_summary.version+(r.quote_summary.stale?' · данные карточки изменились':' · без отправки клиенту');
    quote.textContent=r.quote_summary.stale?'Проверить и пересчитать':'Открыть смету';
    if(r.quote_summary.stale){card.dataset.attention='true';label.classList.add('attention')}
   }else if(site?.quantity!=null){
    amount.textContent='Расчёт…';label.textContent='Предварительная цена';
    previews.push({r,amount,label,note,quote,card});
   }else if(site&&site.quantity===null){
    card.dataset.attention='true';label.classList.add('attention');label.textContent='Нужно уточнение объёма';
    note.textContent='Уточните необходимые параметры перед расчётом.';
   }
   const controls=txt('details','');controls.className='lead-controls';controls.append(txt('summary','Изменить статус и комментарий'));
   const s=document.createElement('select');s.setAttribute('aria-label','Статус заявки');for(const [v,t] of Object.entries(statuses))option(s,v,t);s.value=r.status;
   const statusLabel=txt('label','Статус заявки');statusLabel.append(s);
   const n=document.createElement('textarea');n.setAttribute('aria-label','Внутренний комментарий менеджера');n.placeholder='Внутренний комментарий менеджера…';n.maxLength=2000;n.value=r.note??'';
   const commentLabel=txt('label','Внутренний комментарий');commentLabel.append(n);
   const b=txt('button','Сохранить изменения');b.className='secondary';b.onclick=()=>onUpdate(b,r,s.value,n.value);
   controls.append(statusLabel,commentLabel,b);card.append(controls);enhanceSelect(s,'Статус заявки','status');
   const panel=photoPanel(r);if(panel){const details=txt('details','');details.append(txt('summary','Фото для оценки работ'),panel);card.append(details)}
  }
  root.append(card);
 }
 return previews.length?fillPreviews(previews,active,api):Promise.resolve();
}
async function fillPreviews(previews,active,api){
 let catalogue;
 try{catalogue=await api.current()}catch(e){if(!active())return;for(const p of previews){p.amount.textContent='По смете';p.label.textContent='Расчёт недоступен';p.note.textContent='Обновите список или откройте смету.'}return}
 // Limit concurrent server requests per page. Never update a retired card.
 const queue=previews.slice();await Promise.all(Array.from({length:Math.min(4,queue.length)},async()=>{
  while(queue.length&&active()){
   const p=queue.shift();
   try{const v=await previewLeadPrice(api,catalogue,p.r);if(!active()||!p.card.isConnected)continue;
    if(v){p.amount.textContent=currency(v.amount);p.label.textContent='Требует подтверждения';p.note.textContent='Предварительно по рабочему прайсу · проверьте затраты и смету';p.quote.textContent='Проверить и подтвердить цену'}
    else{p.amount.textContent='По смете';p.label.textContent='Нужно уточнение';p.note.textContent='Подходящий тариф или объём отсутствует.';p.label.classList.add('attention');p.card.dataset.attention='true'}
   }catch(e){if(active()&&p.card.isConnected){p.amount.textContent='По смете';p.label.textContent='Расчёт недоступен';p.note.textContent='Обновите список или откройте смету.'}}
  }
 }));
}

