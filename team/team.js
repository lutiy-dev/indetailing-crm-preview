import {mountAccountProfile} from '../account-profile.js?v=1';
import {photoPanel} from '../photo-reports.js?v=1';
import {CrmClient} from '../api.js?v=10';
import {config} from '../config.js';
const roles={dispatcher:'Диспетчер',brigadier:'Бригадир',employee:'Сотрудник'};
const states={DRAFT:'Черновик',AVAILABLE:'Доступен',RESERVED:'В резерве',ASSIGNED:'Назначен',IN_PROGRESS:'В работе',REPORT:'Ожидает приёмки',COMPLETE:'Завершён',CANCELLED:'Отменён'};
export class TeamClient extends CrmClient{
 clear(){super.clear();this.role=null;this.crewId=null}
 async verifyMember(){const s=await this.request('/rest/v1/rpc/crm_team_flow','POST',{action:'session',p:{}});if(s?.lab!==true||!Object.hasOwn(roles,s.role)){const e=Error('Учётной записи не назначена роль команды');e.code='MEMBERSHIP';throw e}this.role=s.role;this.crewId=s.crew_id??null;}
 call(action,p={}){return this.request('/rest/v1/rpc/crm_v05_call','POST',{action,p})}
 team(action,p={}){return this.request('/rest/v1/rpc/crm_team_flow','POST',{action,p})}
}
export function namespacedStorage(storage){return {getItem:()=>storage.getItem('indetailing.team.access.v1'),setItem:(_,v)=>storage.setItem('indetailing.team.access.v1',v),removeItem:()=>storage.removeItem('indetailing.team.access.v1')}}
const $=id=>document.getElementById(id),E=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e};
const B=(label,fn,cls)=>{const b=E('button',label,cls);b.type='button';b.onclick=fn;return b};
const L=(t,n)=>{const l=E('label',t);l.append(n);return l};
const money=n=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(n);
export function mountTeam(){let storage;try{storage=namespacedStorage(sessionStorage)}catch{}const crm=new TeamClient(config,undefined,storage);let busy=false,epoch=0,offset=0,search='',orders=[],crewRows=[],members=[],tasks=[];
 const say=(txt,bad=false)=>{$('status').textContent=txt;$('status').classList.toggle('error',bad)};
 const clear=()=>{epoch++;orders=[];crewRows=[];members=[];tasks=[];$('orders').replaceChildren();$('crew').replaceChildren();$('team').hidden=true;$('login').hidden=false};
 async function run(fn){if(busy)return;busy=true;const token=epoch;try{await fn(()=>token===epoch)}catch(e){if(token===epoch){say(String(e.message??e),true);if(!crm.token&&!$('team').hidden||e.status===403&&!$('team').hidden){crm.clear();clear();say('Доступ отозван или сессия завершилась. Войдите снова.',true)}}}finally{busy=false}}
 async function open(){$('login').hidden=true;$('team').hidden=false;$('heading').textContent=roles[crm.role]+' · рабочий LAB';offset=0;await load(()=>!$('team').hidden&&!!crm.token)}
 async function load(active){
 const s=await crm.team('session');if(!active())return;if(s.role!==crm.role){crm.clear();clear();throw Error('Роль изменилась, войдите снова.')}
 const personal=crm.role==='employee';$('search').hidden=personal;$('find').hidden=personal;$('prev').hidden=personal;$('next').hidden=personal;$('page').hidden=personal;
 if(personal){tasks=await crm.team('tasks');if(!active())return;renderEmployee();say('Ваши личные задачи загружены.');return}
 const [c,ls,ts,ms]=await Promise.all([crm.call('crew.list'),crm.call('order.list',{limit:50,offset,...(search?{search}: {})}),crm.team('tasks'),crm.role==='brigadier'?crm.team('members'):Promise.resolve([])]);if(!active())return;
 if(!Array.isArray(c)||!Array.isArray(ls)||!Array.isArray(ts)||!Array.isArray(ms))throw Error('Не удалось получить список заказов');crewRows=c;orders=ls;tasks=ts;members=ms;render();say('Заказы загружены из рабочей демо-базы.')
 }
 const taskStates={ASSIGNED:'Назначена',IN_PROGRESS:'В работе',REPORTED:'На приёмке',ACCEPTED:'Принята',CANCELLED:'Отменена'};
 function taskAct(action,p){return run(async active=>{await crm.team(action,p);if(active())await load(active)})}
 function taskCard(t,personal){const card=E('article',null,'card');card.append(E('h3',t.label),E('p',(taskStates[t.state]??t.state)+' · '+t.progress+'%','badge'),E('p',t.order_summary+' · '+t.district+' · срок '+t.due_on),E('p',t.instructions));if(!personal)card.append(E('p','Исполнитель: '+t.employee));if(t.report)card.append(E('p','Отчёт: '+t.report));card.append(photoPanel({crm,scope:{order_id:t.order_id,task_id:t.id},canUpload:personal&&t.order_state==='IN_PROGRESS'&&['ASSIGNED','IN_PROGRESS'].includes(t.state)}));
  if(personal&&t.order_state==='ASSIGNED'&&t.state==='ASSIGNED')card.append(E('p','Работа начнётся после запуска заказа бригадиром.','muted'));
  if(personal&&t.order_state==='IN_PROGRESS'&&['ASSIGNED','IN_PROGRESS'].includes(t.state)){const n=E('input');n.type='number';n.min=t.progress;n.max=100;n.value=t.progress;const report=E('textarea');report.maxLength=1500;report.value=t.report||'';card.append(L('Готовность, %',n),L('Комментарий / отчёт',report),B('Сохранить',()=>{const v=Number(n.value);if(!Number.isInteger(v)||v<t.progress||v>100||v===100&&!report.value.trim()){say('Проверьте процент и отчёт о завершении.',true);return}taskAct('task.progress',{id:t.id,progress:v,report:report.value.trim()})},'primary'))}
  if(!personal&&crm.role==='brigadier'&&['ASSIGNED','IN_PROGRESS','REPORTED'].includes(t.state)){if(t.state==='REPORTED')card.append(B('Принять задачу',()=>taskAct('task.accept',{id:t.id}),'primary'));card.append(B('Отменить задачу',()=>{if(window.confirm('Отменить эту личную задачу?'))taskAct('task.cancel',{id:t.id})}))}return card
 }
 function renderEmployee(){$('crew').replaceChildren(E('p','Мои задачи · только назначенные работы','info'));const root=$('orders');root.replaceChildren();if(!tasks.length)root.append(E('p','Пока нет личных задач. Обратитесь к бригадиру.'));for(const t of tasks)root.append(taskCard(t,true))}
 function taskPanel(o){const d=E('details');d.append(E('summary','Личные задачи сотрудников'));for(const t of tasks.filter(x=>x.order_id===o.id))d.append(taskCard(t,false));
 if(crm.role==='brigadier'&&['ASSIGNED','IN_PROGRESS'].includes(o.state)){
  const sel=E('select');for(const m of members){const op=E('option',m.label);op.value=m.user_id;sel.append(op)}const title=E('input');title.maxLength=160;const note=E('textarea');note.maxLength=1000;let key=crypto.randomUUID();d.append(L('Исполнитель',sel),L('Задача',title),L('Инструкция',note),B('Назначить задачу',()=>{if(!sel.value||!title.value.trim()){say('Выберите сотрудника и укажите задачу.',true);return}taskAct('task.create',{id:key,order_id:o.id,employee_id:sel.value,label:title.value.trim(),instructions:note.value.trim(),confirm:true})},'primary'));
  if(!members.length)d.append(E('p','Администратор должен закрепить сотрудников за бригадой.'));
 }return d}
 function act(o,action,extra){return run(async active=>{if(!window.confirm('Выполнить действие для вымышленного заказа LAB?'))return;await crm.call(action,{id:o.id,...extra});if(active())await load(active)})}
 function reasonAction(o,action,label){const wrap=E('details');wrap.append(E('summary',label));const note=E('textarea');note.maxLength=500;wrap.append(L('Причина',note),B(label,()=>{if(!note.value.trim()){say('Укажите причину',true);return}act(o,action,{reason:note.value.trim()})}));return wrap}
 function render(){const own=crm.role==='brigadier',crewRoot=$('crew');crewRoot.replaceChildren();if(own){const c=crewRows[0];crewRoot.append(E('p',c?'Моя бригада: '+c.label+' · '+(c.members??[]).join(', '):'Бригада пока не назначена. Обратитесь к администратору.','info'))}
 const root=$('orders');root.replaceChildren();if(!orders.length)root.append(E('p','Нет заказов, доступных для вашей роли.'));
 for(const o of orders){const card=E('article',null,'card');card.append(E('h2',o.summary),E('span',states[o.state]??o.state,'badge'),E('p',o.district+' · срок '+o.due_on,'muted'));
 for(const l of o.lines??[])card.append(E('p',l.label+' · '+l.qty+' '+l.unit));if(typeof o.crew_payout==='number')card.append(E('p','Ваша выплата: '+money(o.crew_payout),'info'));if(o.expires&&o.state==='RESERVED')card.append(E('p','Резерв до '+new Date(o.expires).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})));
 if(o.contact)card.append(E('p','Контакт: '+o.contact.name+' · '+o.contact.phone+' · '+o.contact.address,'info'));
 if(o.report)card.append(E('p','Отчёт: '+o.report,'muted'));const row=E('div',null,'row');
 if(o.state==='AVAILABLE'){if(own){row.append(B('Зарезервировать',()=>act(o,'order.claim',{}),'primary'));card.append(reasonAction(o,'order.decline','Отказаться'))}else{const sel=E('select');for(const c of crewRows.filter(x=>x.available&&(x.specs??[]).includes(o.spec))){const a=E('option',c.label);a.value=c.id;sel.append(a)}row.append(L('Бригада',sel),B('Назначить',()=>{if(!sel.value){say('Нет подходящей бригады',true);return}act(o,'order.assign',{crew_id:sel.value})},'primary'))}}
 if(o.state==='RESERVED'){if(!own)row.append(B('Подтвердить резерв',()=>act(o,'order.confirm',{}),'primary'));card.append(reasonAction(o,'order.release','Освободить резерв'))}
 if(o.state==='ASSIGNED'){row.append(B('Начать работу',()=>act(o,'order.start',{}),'primary'));if(!own)card.append(reasonAction(o,'order.release','Снять назначение'))}
 if(o.state==='IN_PROGRESS'){const t=E('textarea');t.maxLength=1500;card.append(L('Отчёт о выполнении',t),B('Передать на приёмку',()=>{if(!t.value.trim()){say('Введите отчёт',true);return}act(o,'order.report',{report:t.value.trim()})},'primary'))}
 if(o.state==='REPORT'&&!own)row.append(B('Принять работу',()=>act(o,'order.complete',{}),'primary'));
 if(!own&&!['COMPLETE','CANCELLED'].includes(o.state))card.append(reasonAction(o,'order.cancel','Отменить заказ'));
 card.append(row);if(!own||o.crew_id===crm.crewId){card.append(photoPanel({crm,scope:{order_id:o.id},canUpload:own&&o.state==='IN_PROGRESS'}));card.append(taskPanel(o))}root.append(card)}
 $('prev').disabled=offset===0;$('next').disabled=orders.length<50;$('page').textContent='Страница '+(offset/50+1)}
 $('form').onsubmit=e=>{e.preventDefault();const form=e.currentTarget,f=new FormData(form);run(async()=>{await crm.signIn(String(f.get('email')).trim(),String(f.get('password')),f.get('remember')==='on');form.reset();await open()})};
 $('logout').onclick=()=>run(async()=>{try{await crm.signOut()}finally{clear();say('Вы вышли')}});$('refresh').onclick=()=>run(load);$('find').onclick=()=>{search=$('search').value.trim().slice(0,120);offset=0;run(load)};$('prev').onclick=()=>{offset=Math.max(0,offset-50);run(load)};$('next').onclick=()=>{offset+=50;run(load)};
 mountAccountProfile({button:$('accountProfile'),crm,onExit:message=>{clear();say(message);}});
 run(async()=>{if(await crm.restore())await open()});return crm}
if(typeof document!=='undefined')mountTeam();


