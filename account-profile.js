export function mountAccountProfile({button,crm,onExit}){
 const e=(tag,text)=>{const x=document.createElement(tag);if(text!=null)x.textContent=text;return x};
 const dialog=e('dialog');dialog.className='account-profile-dialog';dialog.setAttribute('aria-labelledby','accountProfileTitle');
 const title=e('h2','Моя учётная запись');title.id='accountProfileTitle';
 const mail=e('p');mail.className='account-profile-mail';
 const info=e('p','Смена электронной почты потребует подтверждения нового адреса. Пока почтовый сервис не подключён — адрес изменить нельзя.');
 const form=e('form');form.noValidate=true;form.setAttribute('aria-label','Смена собственного пароля');
 const field=(label,autocomplete)=>{const l=e('label',label),i=e('input');i.type='password';i.autocomplete=autocomplete;i.required=true;i.maxLength=128;l.append(i);form.append(l);return i};
 const current=field('Текущий пароль','current-password'),password=field('Новый пароль','new-password'),repeat=field('Повторите новый пароль','new-password');
 password.minLength=repeat.minLength=12;
 const hint=e('p','От 12 символов, до 72 байт. После смены войдите снова с новым паролем.');hint.className='account-profile-hint';
 const show=e('input');show.type='checkbox';const showLabel=e('label',' Показать пароли');showLabel.className='account-profile-check';showLabel.prepend(show);
 const status=e('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const row=e('div');row.className='toolbar';const submit=e('button','Сохранить новый пароль и выйти');submit.type='submit';submit.className='primary';const cancel=e('button','Отмена');cancel.type='button';cancel.className='secondary';row.append(submit,cancel);
 form.append(hint,showLabel,status,row);dialog.append(title,mail,info,form);document.body.append(dialog);
 let busy=false;
 function clear(){form.reset();[current,password,repeat].forEach(x=>x.type='password');status.textContent=''}
 function close(){if(dialog.open)dialog.close();clear()}
 function setBusy(value){busy=value;[current,password,repeat,show,cancel,submit].forEach(x=>x.disabled=value)}
 button.onclick=()=>{if(!crm.token||!crm.user?.email)return;clear();mail.textContent='Ваша почта: '+crm.user.email;dialog.showModal();current.focus()};
 cancel.onclick=()=>{if(!busy)close()};dialog.addEventListener('cancel',ev=>{if(busy)ev.preventDefault()});dialog.addEventListener('close',clear);
 show.onchange=()=>{[current,password,repeat].forEach(x=>x.type=show.checked?'text':'password')};
 form.onsubmit=async ev=>{
  ev.preventDefault();if(busy)return;
  let c=current.value,p=password.value,r=repeat.value;
  current.value=password.value=repeat.value='';show.checked=false;[current,password,repeat].forEach(x=>x.type='password');
  setBusy(true);status.textContent='Проверяем текущий пароль…';
  try{await crm.changeOwnPassword(c,p,r);close();onExit('Пароль изменён. Войдите с новым паролем.')}
  catch(err){const message=String(err?.message??'Не удалось сменить пароль');if(!crm.token){close();onExit(message)}else status.textContent=message}
  finally{c=p=r='';setBusy(false)}
 };
 return {close};
}
