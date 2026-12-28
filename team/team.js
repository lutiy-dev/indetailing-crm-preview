import {CrmClient} from '../api.js?v=8';
import {config} from '../config.js';
const roles={dispatcher:'Диспетчер',brigadier:'Бригадир'};
const states={DRAFT:'Черновик',AVAILABLE:'Доступен',RESERVED:'В резерве',ASSIGNED:'Назначен',IN_PROGRESS:'В работе',REPORT:'Ожидает приёмки',COMPLETE:'Завершён',CANCELLED:'Отменён'};
export class TeamClient extends CrmClient{
 clear(){super.clear();this.role=null;this.crewId=null}
 async verifyMember(){const s=await this.request('/rest/v1/rpc/crm_v05_call','POST',{action:'session',p:{}});if(s?.lab!==true||!Object.hasOwn(roles,s.role)){const e=Error('Учётная запись не назначена бригадиром или диспетчером');e.code='MEMBERSHIP';throw e}this.role=s.role;this.crewId=s.crew_id??null;}
 call(action,p={}){return this.request('/rest/v1/rpc/crm_v05_call','POST',{action,p})}
}
export function namespacedStorage(storage){return {getItem:()=>storage.getItem('indetailing.team.access.v1'),setItem:(_,v)=>storage.setItem('indetailing.team.access.v1',v),removeItem:()=>storage.removeItem('indetailing.team.access.v1')}}
const $=id=>document.getElementById(id),E=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e};
const B=(label,fn,cls)=>{const b=E('button',label,cls);b.type='button';b.onclick=fn;return b};
const L=(t,n)=>{const l=E('label',t);l.append(n);return l};
const money=n=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(n);
export function mountTeam(){let storage;try{storage=namespacedStorage(sessionStorage)}catch{}const crm=new TeamClient(config,undefined,storage);let busy=false,epoch=0,offset=0,search='',orders=[],crewRows=[];
 const say=(txt,bad=false)=>{$('status').textContent=txt;$('status').classList.toggle('error',bad)};
 const clear=()=>{epoch++;orders=[];crewRows=[];$('orders').replaceChildren();$('crew').replaceChildren();$('team').hidden=true;$('login').hidden=false};
 async function run(fn){if(busy)return;busy=true;const token=epoch;try{await fn(()=>token===epoch)}catch(e){if(token===epoch){say(String(e.message??e),true);if(!crm.token&&!$('team').hidden||e.status===403&&!$('team').hidden){crm.clear();clear();say('Доступ отозван или сессия завершилась. Войдите снова.',true)}}}finally{busy=false}}
 async function open(){$('login').hidden=true;$('team').hidden=false;$('heading').textContent=roles[crm.role]+' · рабочий LAB';offset=0;await load(()=>!$('team').hidden&&!!crm.token)}
 async function load(active){const [s,c,ls]=await Promise.all([crm.call('session'),crm.call('crew.list'),crm.call('order.list',{limit:50,offset,...(search?{search}: {})})]);if(!active())return;if(s.role!==crm.role){crm.clear();clear();throw Error('Роль изменилась, войдите снова.')}if(!Array.isArray(c)||!Array.isArray(ls))throw Error('Не удалось получить список заказов');crewRows=c;orders=ls;render();say('Заказы загружены из рабочей демо-базы.')}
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
 card.append(row);root.append(card)}
 $('prev').disabled=offset===0;$('next').disabled=orders.length<50;$('page').textContent='Страница '+(offset/50+1)}
 $('form').onsubmit=e=>{e.preventDefault();const form=e.currentTarget,f=new FormData(form);run(async()=>{await crm.signIn(String(f.get('email')).trim(),String(f.get('password')),f.get('remember')==='on');form.reset();await open()})};
 $('logout').onclick=()=>run(async()=>{try{await crm.signOut()}finally{clear();say('Вы вышли')}});$('refresh').onclick=()=>run(load);$('find').onclick=()=>{search=$('search').value.trim().slice(0,120);offset=0;run(load)};$('prev').onclick=()=>{offset=Math.max(0,offset-50);run(load)};$('next').onclick=()=>{offset+=50;run(load)};
 run(async()=>{if(await crm.restore())await open()});return crm}
if(typeof document!=='undefined')mountTeam();
