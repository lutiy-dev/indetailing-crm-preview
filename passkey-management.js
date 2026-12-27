// Explicit, private management actions; no automatic list or removal.
export function mountPasskeyManagement({root,lab,canUse,onMessage=()=>{}}){
 let epoch=0,busy=false;
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};
 const button=(text,action)=>{const b=el('button',text);b.type='button';b.className='secondary';b.onclick=action;return b};
 const heading=el('h3','Ключи доступа'),hint=el('p','Только личные учебные ключи. Отзыв не меняет пароль или MFA. Ключ может остаться в менеджере устройства, но сервер перестанет принимать его.'),status=el('p'),items=el('div');status.setAttribute('role','status');
 const allowed=()=>lab.available()&&canUse(),say=msg=>{status.textContent=msg;onMessage(msg)};
 const refresh=button('Показать мои ключи',()=>run(async current=>{const data=await lab.list({canCommit:current});if(current())draw(data)}));
 const cancel=button('Отменить операцию',()=>{lab.cancel();epoch++;busy=false;items.replaceChildren();update();say('Операция отменена. Если отзыв уже был отправлен, обновите список для проверки.')});cancel.hidden=true;
 function update(){refresh.disabled=busy||!allowed();cancel.hidden=!busy;for(const b of items.querySelectorAll('button'))b.disabled=busy;}
 async function run(work){if(busy||!allowed())return;busy=true;const e=++epoch,current=()=>e===epoch&&allowed();update();try{await work(current)}catch(err){if(current())say(err.message+' Обновите список при необходимости.')}finally{if(e===epoch){busy=false;update()}}}
 function draw(keys){items.replaceChildren();if(!keys.length){items.append(el('p','Нет зарегистрированных ключей'));say('Список подтверждён сервером');return}
 for(const key of keys){
  const row=el('article'),title=el('strong',key.friendly_name||'Ключ доступа'),date=v=>v?new Date(v).toLocaleString('ru-RU'):'—';
  row.className='event';row.append(title,el('p','Создан: '+date(key.created_at)+' · Последнее использование: '+date(key.last_used_at)),el('p','ID: '+key.id));
  const open=button('Отозвать этот ключ',()=>{open.hidden=true;confirm.hidden=false});
  const confirm=el('div');confirm.hidden=true;
  const check=el('input');check.type='checkbox';const label=el('label');label.className='check';label.append(check,document.createTextNode(' Подтверждаю отзыв именно этого ключа. Пароль остаётся резервным.'));
  const typed=el('input');typed.autocomplete='off';const phrase=el('label','Введите REVOKE '+key.id);phrase.append(typed);
  const abort=button('Отмена',()=>{confirm.hidden=true;check.checked=false;typed.value='';open.hidden=false});
  const remove=button('Подтвердить отзыв',()=>{if(!check.checked||typed.value!=='REVOKE '+key.id){say('Подтвердите выбранный ключ и введите код точно');return}run(async current=>{const remaining=await lab.revoke({id:key.id,confirmed:check.checked,typed:typed.value,canCommit:current});if(current()){draw(remaining);say('Отзыв подтверждён сервером. Пароль и MFA не изменены.')}})});
  confirm.append(label,phrase,remove,abort);row.append(open,confirm);items.append(row);
 }say('Список подтверждён сервером');}
 root.replaceChildren(heading,hint,refresh,cancel,status,items);
 return {reset(){epoch++;busy=false;items.replaceChildren();status.textContent='';update()},update};
}
