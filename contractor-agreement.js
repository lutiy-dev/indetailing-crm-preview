const fields=[['subject','Предмет работ / услуг'],['price','Стоимость / ставка и состав цены'],['deadline','Сроки и график'],['payment','Порядок расчётов'],['acceptance','Порядок сдачи и приёмки'],['obligations','Обязанности сторон'],['termination','Ответственность и прекращение'],['notes','Дополнительные условия']];
const E=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e};
const B=(text,fn)=>{const b=E('button',text,'secondary');b.type='button';b.onclick=fn;return b};
export const agreementApi=crm=>(action,p)=>crm.request('/rest/v1/rpc/crm_partner_agreement_flow','POST',{p_action:action,p});
export function agreementSections(doc){
 const p=doc?.payload;if(p?.mode!=='LAB_DRAFT'||!p.partner||!p.terms)throw Error('INVALID_AGREEMENT');
 const co=p.company;const sections=[['Компания',co?[co.legalName,co.inn&&'ИНН '+co.inn,co.ogrn&&'ОГРН/ОГРНИП '+co.ogrn,co.kpp&&'КПП '+co.kpp,co.legalAddress,co.bankName,co.bankAccount&&'Р/с '+co.bankAccount,co.bik&&'БИК '+co.bik].filter(Boolean).join('\n'):'Реквизиты компании не опубликованы.'],['Подрядчик',[p.partner.name,p.partner.legal_status,p.partner.requisites,p.partner.agreement_ref].filter(Boolean).join('\n')]];
 for(const [k,l] of fields)sections.push([l,p.terms[k]||'Не согласовано']);
 return sections;
}
export function renderAgreementFile(doc){
 const dd=document.implementation.createHTMLDocument('Черновик соглашения с подрядчиком LAB'),add=(tag,text)=>{const x=dd.createElement(tag);x.textContent=text;return x};const style=add('style','body{max-width:760px;margin:42px auto;padding:0 20px;font:15px/1.6 system-ui;color:#222}h1{font:29px Georgia;color:#987b51}h2{font-size:18px}p{white-space:pre-wrap;overflow-wrap:anywhere}.warning{font-weight:bold;border:2px solid #987b51;padding:12px}@media print{body{margin:0}}');dd.head.append(style);
 const warn=add('p','УЧЕБНЫЙ ЧЕРНОВИК LAB. Не подписан, не предназначен для передачи третьим лицам. Условия и реквизиты требуют проверки до использования.');warn.className='warning';dd.body.append(add('h1','Соглашение с подрядчиком'),warn,add('p','Черновик № '+doc.id+' · '+new Date(doc.created_at).toLocaleString('ru-RU')+' · версия компании '+(doc.company_version??'не опубликована')));
 for(const [name,value] of agreementSections(doc))dd.body.append(add('h2',name),add('p',value));
 dd.body.append(add('p','Печать → Сохранить как PDF. Подписание и отправка в CRM не предусмотрены.'));return '<!doctype html>'+dd.documentElement.outerHTML;
}
function download(doc){const url=URL.createObjectURL(new Blob([renderAgreementFile(doc)],{type:'text/html;charset=utf-8'})),a=E('a');a.href=url;a.download='InDetailing-contractor-'+doc.id.slice(0,8)+'-LAB.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
export function mountAgreementEditor({root,crm,partner,isActive=()=>true,onError=()=>{}}){
 const call=agreementApi(crm),box=E('section',null,'card'),status=E('p',null,'sub'),history=E('div'),fieldsEl={};status.setAttribute('role','status');
 box.append(E('h3','Договор с подрядчиком · '+partner.name),E('p','Черновик LAB. Сохранённые условия и реквизиты не меняются при последующем редактировании карточки. Ничего не отправляется.','sub'));
 if(!partner.archived){for(const [k,l] of fields){const label=E('label',l),t=E('textarea');t.maxLength=1500;t.rows=k==='subject'?3:2;label.append(t);fieldsEl[k]=t;box.append(label)}}
 let busy=false,op=null;const valid=()=>isActive()&&box.isConnected;
 async function run(fn){if(!valid()||busy)return;busy=true;try{await fn()}catch(e){if(valid()){status.textContent='Не удалось: '+String(e.message??e);onError(e)}}finally{busy=false}}
 async function load(){const items=await call('list',{partner_id:partner.id});if(!valid())return;history.replaceChildren();for(const item of items){const row=E('div');row.append(E('p','Черновик · '+new Date(item.created_at).toLocaleString('ru-RU')+' · '+(item.payload.terms.subject||'')),B('Скачать для печати',()=>{if(valid())download(item)}));history.append(row)}if(!items.length)history.append(E('p','Сохранённых договоров пока нет.'))}
 if(!partner.archived)box.append(B('Сохранить новый черновик',()=>run(async()=>{const terms=Object.fromEntries(Object.entries(fieldsEl).map(([k,t])=>[k,t.value.trim()]));if(!terms.subject){status.textContent='Укажите предмет работ.';return}if(!window.confirm('Сохранить учебный черновик договора без отправки и подписания?'))return;const p={partner_id:partner.id,revision:partner.revision,terms,confirm:true},key=JSON.stringify(p);if(op?.key!==key)op={key,id:crypto.randomUUID()};await call('create',{...p,operation_id:op.id});if(valid()){op=null;status.textContent='Черновик сохранён. Можно скачать для печати.';for(const t of Object.values(fieldsEl))t.value='';await load()}})));
 box.append(status,B('Обновить историю',()=>run(load)),history,B('Закрыть',()=>root.replaceChildren()));root.replaceChildren(box);run(load);
}
