import {config} from '../config.js';
import {Activation,LinkRecovery,readRecoveryFragment} from './activation.js?v=4';
const form=document.getElementById('activateForm'),message=document.getElementById('message'),success=document.getElementById('success'),show=document.getElementById('showPasswords'),intro=document.getElementById('activationIntro'),title=document.querySelector('h1'),button=form.querySelector('button');
const mode=new URLSearchParams(location.search).get('mode')==='recovery'?'recovery':'invite';
const a=new Activation(config,undefined,mode);
let linkFlow=null,linkMode=false,linkReady=false;
const codeField=form.elements.code;
if(mode==='recovery'){
  title.textContent='Восстановление пароля';
  intro.textContent='Введите свою почту и новый одноразовый код восстановления. Придумайте новый пароль (12–72 символа).';
}
if(location.hash){
  linkMode=true;title.textContent='Восстановление пароля';
  // Remove URL credentials before making any requests and never persist them.
  let fragment=location.hash;
  history.replaceState(null,'',location.pathname+location.search);
  codeField.disabled=true;codeField.closest('label').remove();
form.elements.password.disabled=form.elements.repeat.disabled=show.disabled=true;
  form.elements.email.readOnly=true;button.disabled=true;
  intro.textContent='Проверяем персональную ссылку. Новый пароль будет установлен только для указанной учётной записи.';
  try {
    let parsed=readRecoveryFragment(fragment);fragment='';
    if(!parsed)throw Error('Ссылка недействительна. Запросите новое письмо.');
    linkFlow=new LinkRecovery(config,parsed.access);parsed=null;
    linkFlow.identify().then(email=>{
      form.elements.email.value=email;linkReady=true;button.disabled=false;
form.elements.password.disabled=form.elements.repeat.disabled=show.disabled=false;
      intro.textContent='Придумайте новый пароль для своей учётной записи. После смены войдите в CRM заново.';
      form.elements.password.focus();
    }).catch(err=>{message.textContent=err.message;message.focus();});
  }catch(err){fragment='';message.textContent=err.message;message.focus();}
}
show.onchange=()=>{for(const n of ['password','repeat'])form.elements[n].type=show.checked?'text':'password'};
form.onsubmit=async e=>{
  e.preventDefault();if(button.disabled||linkMode&&!linkReady)return;
  button.disabled=true;message.textContent=linkMode?'Устанавливаем новый пароль…':'Проверяем код и устанавливаем пароль…';
  let password=form.elements.password.value,repeat=form.elements.repeat.value;
  const email=form.elements.email.value,code=codeField.value;
  if(linkMode){form.elements.password.value=form.elements.repeat.value='';show.checked=false;show.onchange();}
  try{
    if(linkMode)await linkFlow.setPassword(password,repeat);
    else await a.activate(email,code,password,repeat,step=>{message.textContent=step;});
    form.reset();form.hidden=true;success.textContent='Пароль установлен. Перейдите ко входу в CRM.';
  }catch(err){message.textContent=err.message||'Не удалось выполнить активацию. Проверьте подключение и повторите.';message.focus();}
  finally{password=repeat='';button.disabled=false;}
};
