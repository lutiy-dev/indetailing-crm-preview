import {config} from '../config.js';
import {Activation,LinkRecovery,recoveryHistory,clearRecoveryHistory} from './activation.js?v=6';
const form=document.getElementById('activateForm'),message=document.getElementById('message'),success=document.getElementById('success'),show=document.getElementById('showPasswords'),intro=document.getElementById('activationIntro'),title=document.querySelector('h1'),button=form.querySelector('button');
const mode=new URLSearchParams(location.search).get('mode')==='recovery'?'recovery':'invite';
const a=new Activation(config,undefined,mode);
let linkFlow=null,linkMode=false,linkReady=false;
const codeField=form.elements.code;
if(mode==='recovery'){
  title.textContent='Восстановление пароля';
  intro.textContent='Введите свою почту и новый одноразовый код восстановления. Придумайте новый пароль (12–72 символа).';
}
const nativeType=new URLSearchParams(location.hash.replace(/^#/, '')).get('type');
const linkType=nativeType==='invite'?'invite':nativeType==='recovery'?'recovery':history.state?.mode==='invite'?'invite':mode;
const nav=recoveryHistory(location.hash,history.state,Date.now(),linkType);
const clearHistory=()=>{try{history.replaceState(clearRecoveryHistory(),'',location.pathname+location.search);}catch{}};
let expireTimer=null;
if(nav.active){
  linkMode=true;title.textContent=linkType==='invite'?'Активация учётной записи':'Восстановление пароля';
  codeField.disabled=true;codeField.closest('label').remove();
  form.elements.password.disabled=form.elements.repeat.disabled=show.disabled=true;
  form.elements.email.readOnly=true;button.disabled=true;
  intro.textContent='Проверяем персональную ссылку. Новый пароль будет установлен только для указанной учётной записи.';
  try {
    // Limit recovery to this history entry; remove credentials from the address.
    history.replaceState(nav.state,'',location.pathname+location.search);
    if(nav.error)throw Error(nav.error);
    const expiresAt=nav.state.expiresAt;
    linkFlow=new LinkRecovery(config,nav.state.access);
    delete nav.state.access;
    expireTimer=setTimeout(()=>{
      clearHistory();linkReady=false;button.disabled=true;
      form.elements.password.disabled=form.elements.repeat.disabled=show.disabled=true;
      message.textContent='Время действия ссылки истекло. Запросите новое письмо.';
    },Math.max(0,expiresAt-Date.now()));
    linkFlow.identify().then(email=>{
      if(Date.now()>=expiresAt){clearHistory();return;}
      form.elements.email.value=email;linkReady=true;button.disabled=false;
      form.elements.password.disabled=form.elements.repeat.disabled=show.disabled=false;
      intro.textContent='Придумайте новый пароль для своей учётной записи. После смены войдите в CRM заново.';
      form.elements.password.focus();
    }).catch(err=>{clearHistory();message.textContent=err.message;message.focus();});
  }catch(err){clearHistory();message.textContent=err.message;message.focus();}
}
show.onchange=()=>{for(const n of ['password','repeat'])form.elements[n].type=show.checked?'text':'password'};
form.onsubmit=async e=>{
  e.preventDefault();if(button.disabled||linkMode&&!linkReady)return;
  button.disabled=true;message.textContent=linkMode?'Устанавливаем новый пароль…':'Проверяем код и устанавливаем пароль…';
  let password=form.elements.password.value,repeat=form.elements.repeat.value;
  const email=form.elements.email.value,code=codeField.value;
  if(linkMode){if(password!==repeat||password.length<12||new TextEncoder().encode(password).length>72){message.textContent='Пароли должны совпадать: от 12 символов, до 72 байт.';button.disabled=false;return;}clearHistory();form.elements.password.value=form.elements.repeat.value='';show.checked=false;show.onchange();}
  try{
    if(linkMode)await linkFlow.setPassword(password,repeat);
    else await a.activate(email,code,password,repeat,step=>{message.textContent=step;});
    if(expireTimer!==null)clearTimeout(expireTimer);linkReady=false;form.reset();form.hidden=true;success.textContent='Пароль установлен. Перейдите ко входу в CRM.';
  }catch(err){message.textContent=err.message||'Не удалось выполнить активацию. Проверьте подключение и повторите.';message.focus();}
  finally{password=repeat='';button.disabled=linkMode&&!linkReady;}
};
