// Display-only workflow guidance; never calls an API or mutates a record.
export const STAGES=Object.freeze([
 {id:'lead',label:'Заявка',view:'leads',hint:'Создайте тестовую заявку или откройте существующую.'},
 {id:'estimate',label:'Смета',view:'finance',anchor:'workflowEstimateAnchor',hint:'Выберите заявку, рассчитайте и сохраните смету.'},
 {id:'order',label:'Заказ',view:'operations',hint:'Создайте заказ из согласованной сметы и проверьте срок.'},
 {id:'execution',label:'Исполнение',view:'operations',hint:'Назначьте бригаду, начните работу и получите отчёт.'},
 {id:'acceptance',label:'Приёмка',view:'operations',hint:'Проверьте отчёт и примите выполненную работу.'},
 {id:'finance',label:'Финансы',view:'finance',anchor:'workflowFinanceAnchor',hint:'Откройте заказ, проверьте поступления, расходы и итог.'},
].map(Object.freeze));
export const stageRoute=id=>STAGES.find(s=>s.id===id)??null;
export function stageForView(view,current){
 if(view==='pricing')return 'estimate';
 if(stageRoute(current)?.view===view)return current;
 return STAGES.find(s=>s.view===view)?.id??null;
}
export function orderProgress({state,linked=false,closed=false}={}){
 const byState={DRAFT:'order',AVAILABLE:'execution',RESERVED:'execution',ASSIGNED:'execution',IN_PROGRESS:'execution',REPORT:'acceptance',COMPLETE:'finance'};
 if(!Object.hasOwn(byState,state))return {current:null,done:[],cancelled:state==='CANCELLED',unknown:state!=='CANCELLED'};
 const current=state==='COMPLETE'&&closed===true?null:byState[state];
 const done=STAGES.slice(0,current===null?STAGES.length:STAGES.findIndex(s=>s.id===current)).map(s=>s.id).filter(s=>linked===true||!['lead','estimate'].includes(s));
 return {current,done,cancelled:false,unknown:false};
}
function el(doc,tag,content,cls){
 const e=doc.createElement(tag);if(content!=null)e.textContent=content;if(cls)e.className=cls;return e;
}
const number=i=>String(i+1).padStart(2,'0');
export function mountWorkflowGuide({root,onNavigate}){
 const doc=root.ownerDocument;let current=null;let lastView='overview';
 const label=el(doc,'p','Маршрут заказа','workflow-kicker');
 const line=el(doc,'p','','workflow-heading');line.setAttribute('aria-live','polite');
 const rail=el(doc,'nav',null,'workflow-rail');rail.setAttribute('aria-label','Этапы работы');
 const hint=el(doc,'p','','workflow-hint');hint.setAttribute('role','status');
 const buttons=STAGES.map((s,i)=>{const b=el(doc,'button',number(i)+' '+s.label,'workflow-chip');b.type='button';b.dataset.stage=s.id;b.onclick=()=>{
   current=s.id;render(true);onNavigate(s);
 };return b});
 rail.append(...buttons);root.replaceChildren(label,line,rail,hint);
 function render(center=false){
  const n=STAGES.findIndex(s=>s.id===current);
  line.textContent=n<0?'Выберите этап работы':'Этап '+(n+1)+' из '+STAGES.length+' · '+STAGES[n].label;
  hint.textContent=n<0?'Заявка → смета → заказ → исполнение → приёмка → финансы. Статус каждого заказа указан в его карточке.':STAGES[n].hint;
  buttons.forEach((b,i)=>{if(i===n)b.setAttribute('aria-current','step');else b.removeAttribute('aria-current')});
  if(center&&n>=0)rail.scrollLeft=Math.max(0,buttons[n].offsetLeft-rail.offsetLeft-(rail.clientWidth-buttons[n].offsetWidth)/2);
 }
 render();
 return {syncView(view){lastView=view;const next=stageForView(view,current);if(next!==current){current=next;render(true)}else render();},get current(){return current},get view(){return lastView}};
}
export function makeOrderProgress(doc,record){
 const p=orderProgress(record),box=el(doc,'div',null,'workflow-order-progress');
 box.append(el(doc,'p',p.cancelled?'Заказ отменён':p.unknown?'Статус требует уточнения':p.current?'Текущий этап: '+stageRoute(p.current).label:record.linked===true?'Все этапы отмечены завершёнными':'Финансовый результат закрыт','workflow-order-caption'));
 if(p.cancelled||p.unknown)return box;
 const list=el(doc,'ol',null,'workflow-rail');list.setAttribute('aria-label','Подтверждённые этапы заказа');list.tabIndex=0;
 for(const [i,s] of STAGES.entries()){
  const done=p.done.includes(s.id),current=p.current===s.id,li=el(doc,'li',(done?'✓ ':'')+number(i)+' '+s.label,'workflow-chip');
  li.dataset.state=done?'done':current?'current':'pending';
  if(current)li.setAttribute('aria-current','step');
  li.setAttribute('aria-label',s.label+': '+(done?'завершено':current?'текущий этап':'нет подтверждения'));
  list.append(li);
 }
 box.append(list);
 if(!record.linked)box.append(el(doc,'p','Связь со сметой не подтверждена.','workflow-order-caption'));
 return box;
}
