import {mountFinanceReport} from './report-ui.js?v=1';
const rpc='/rest/v1/rpc/';
const stages={DRAFT:'Черновик',AVAILABLE:'Доступен',RESERVED:'Резерв',ASSIGNED:'Назначен',IN_PROGRESS:'В работе',REPORT:'Отчёт',COMPLETE:'Завершён',CANCELLED:'Отменён'};
const events={LEAD_CREATED:'Создана заявка',STATUS_CHANGED:'Изменён статус',NOTE_CHANGED:'Изменён комментарий',LEAD_EDITED:'Изменена карточка',LEAD_ARCHIVED:'В архиве',LEAD_RESTORED:'Восстановлена',LEAD_SYNTHETIC_VERIFIED:'Проверены учебные данные',LEAD_PURGED:'Удалена ошибочная заявка'};
const ms=86400000;
const dateNumber=s=>{if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return null;const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s?t:null};
const day=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const safeCount=n=>Number.isSafeInteger(n)&&n>=0?n:null;
export function deadlineModel(rows,today=day()){
 const now=dateNumber(today);if(now===null||!Array.isArray(rows))throw Error('INVALID_DEADLINES');
 return rows.filter(o=>o&&typeof o.id==='string'&&Object.hasOwn(stages,o.state)&&!['COMPLETE','CANCELLED'].includes(o.state)).map(o=>{
  const due=dateNumber(o.due_on),days=due===null?null:(due-now)/ms;
  const tone=days===null?'unknown':days<0?'overdue':days===0?'today':days<=2?'soon':days<=7?'upcoming':'later';
  const label=days===null?'Срок не указан':days<0?'Просрочено · '+(-days)+' дн.':days===0?'Сегодня':days===1?'Завтра':'Через '+days+' дн.';
  return {id:o.id,summary:String(o.summary??'Заказ').slice(0,180),state:o.state,stateLabel:stages[o.state],due:due===null?null:o.due_on,days,tone,label,priority:Number.isInteger(o.priority)?o.priority:0};
 }).sort((a,b)=>(a.days??Infinity)-(b.days??Infinity)||b.priority-a.priority||a.id.localeCompare(b.id));
}
export async function loadOverview(crm,active=()=>true,today=day()){
 const requireActive=()=>{if(!active())throw Error('CLOSED')};
 requireActive();const auth=await crm.request(rpc+'crm_v05_call','POST',{action:'session',p:{}});requireActive();if(auth?.role!=='admin'||auth.lab!==true)throw Error('DENIED');
 const [stats,feed,finance]=await Promise.all([crm.request(rpc+'crm_management_analytics','POST',{}),crm.request('/rest/v1/crm_activity?select=event_id,occurred_at,action,request_id,from_status,to_status&order=event_id.desc&limit=8','GET'),crm.request(rpc+'crm_finance_overview','POST',{})]);requireActive();
 if(stats?.kind!=='working_lab'||!Array.isArray(feed))throw Error('INVALID_OVERVIEW');
 const rows=[],seen=new Set();let complete=false;
 for(let offset=0;offset<500;offset+=100){requireActive();const page=await crm.request(rpc+'crm_v05_call','POST',{action:'order.list',p:{limit:100,offset}});requireActive();if(!Array.isArray(page)||page.length>100)throw Error('INVALID_ORDERS');for(const row of page){if(!row||typeof row.id!=='string'||seen.has(row.id))throw Error('INVALID_ORDER_PAGE');seen.add(row.id);rows.push(row)}if(page.length<100){complete=true;break}}
 const activeCount=safeCount(stats.counts?.active),quoted=safeCount(finance?.activeQuoted);if(activeCount===null||quoted===null||quoted>activeCount)throw Error('INVALID_COUNTS');
 for(const key of ['cashInMinor','cashOutMinor','cashNetMinor','receivableMinor','payableMinor','operatingResultMinor'])if(!Number.isSafeInteger(finance?.[key]))throw Error('INVALID_FINANCE_OVERVIEW');
 return {active:activeCount,quoted,finance,orders:deadlineModel(rows,today),complete,events:feed.slice(0,8).map(e=>({action:events[e.action]??'Событие журнала',at:String(e.occurred_at??''),requestId:String(e.request_id??'').slice(0,8)}))};
}
const make=(tag,txt,cls)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;if(cls)n.className=cls;return n};
const button=(text,fn)=>{const b=make('button',text,'secondary');b.type='button';b.onclick=fn;return b};
export function mountOverview({root,crm,onOpen=()=>{},onError=()=>{}}){
 let dead=false,epoch=0;const heading=make('div',null,'overview-heading'),status=make('p',null,'overview-caption'),body=make('div');
 status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const refresh=button('Обновить',()=>load()),reportRoot=make('div');heading.append(make('h2','Обзор'),refresh);root.replaceChildren(heading,status,reportRoot,body);const report=mountFinanceReport({root:reportRoot,crm,onError});heading.append(button('Финансовый отчёт',()=>report.open()));
 function metric(title,value,target){const b=button('',()=>onOpen(target));b.className='overview-metric';b.append(make('span',title),make('strong',String(value)));return b}
 async function load(){const token=++epoch,active=()=>!dead&&token===epoch;refresh.disabled=true;status.textContent='Загрузка рабочего LAB…';body.replaceChildren();try{
   const m=await loadOverview(crm,active);if(!active())return;const cards=make('div',null,'overview-metrics');cards.append(metric('Активные заявки',m.active,'leads'),metric('Заявки со сметой',m.quoted,'finance'),metric(m.complete?'Открытые заказы':'Открытые заказы (часть списка)',m.orders.length,'operations'));
   const cash=make('div',null,'overview-metrics'),rub=n=>n==null?'Нет закрытых заказов':new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(n/100);for(const [label,key] of [['Поступления','cashInMinor'],['Денежные расходы','cashOutMinor'],['Денежный поток','cashNetMinor'],['К получению','receivableMinor'],['К выплате','payableMinor'],['Прибыль закрытых заказов','closedOrderProfitMinor']])cash.append(metric(label,rub(m.finance[key]),'finance'));
   const grid=make('div',null,'overview-grid'),tasks=make('section',null,'overview-section'),feed=make('section',null,'overview-section');
   tasks.append(make('h3','Сроки и задачи'),make('p','Чем ближе срок, тем теплее карточка. Сроки по Москве.','overview-caption'));
   if(!m.complete)tasks.append(make('p','Показаны загруженные первые 500 записей. Полный список в заказах.','overview-caption'));
   if(!m.orders.length)tasks.append(make('p','Нет открытых заказов.'));
   for(const o of m.orders.slice(0,20)){const row=make('article',null,'overview-task');row.dataset.tone=o.tone;row.append(make('strong',o.summary),make('p',o.stateLabel+' · '+(o.due??'Без даты')),make('span',o.label,'overview-badge'));tasks.append(row)}
   tasks.append(button('Все заказы',()=>onOpen('operations')));
   feed.append(make('h3','Последние события'));
   if(!m.events.length)feed.append(make('p','Пока нет событий.'));
   for(const e of m.events){const item=make('article',null,'overview-event'),t=new Date(e.at);item.append(make('strong',e.action),make('p',(Number.isFinite(t.getTime())?t.toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}):'Дата не указана')+(e.requestId?' · Заявка '+e.requestId:'')));feed.append(item)}
   feed.append(button('Журнал действий',()=>onOpen('activity')));grid.append(tasks,feed);body.replaceChildren(cards,make('h3','Финансы · фактические записи'),cash,make('p','Учтённый денежный поток нового журнала, не остаток банковского счёта. Смета не равна оплате. Общие расходы и закупки учитываются отдельно.','overview-caption'),grid);status.textContent='Рабочий LAB · обновлено '+new Date().toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК';
  }catch(e){if(active()){body.replaceChildren();status.textContent='Не удалось загрузить обзор. Повторите обновление.';onError(e)}}finally{if(active())refresh.disabled=false}}
 load();return {dispose(){dead=true;epoch++;report.dispose();root.replaceChildren()}};
}

