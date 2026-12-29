export class Activation {
  constructor(config,fetcher=(...args)=>globalThis.fetch(...args),mode='invite'){if(!config.url.startsWith('https://')||!config.publishableKey.startsWith('sb_publishable_'))throw Error('Неверная конфигурация');this.base=config.url.replace(/\/$/,'');this.key=config.publishableKey;this.fetcher=fetcher;this.session=null;this.mode=mode==='recovery'?'recovery':'invite';}
  async call(path,method,body,access){
    const headers={apikey:this.key,'Content-Type':'application/json'};if(access)headers.Authorization='Bearer '+access;
    const controller=typeof AbortController==='function'?new AbortController():null;const timer=controller?setTimeout(()=>controller.abort(),15000):null;try{return await this.fetcher(this.base+'/auth/v1'+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'omit',signal:controller?.signal})}catch{throw Error('Нет связи с сервером. Введённые данные сохранены. Повторите после проверки подключения.')}finally{if(timer!==null)clearTimeout(timer)}
  }
  async json(r){try{return await r.json()}catch{throw Error('Ответ сервера прерван. Данные не очищены; проверьте состояние учётной записи, прежде чем повторять код.')}}
  async activate(email,code,password,repeat,progress=()=>{}){
    email=String(email).trim().toLowerCase();code=String(code).trim();
    if(!/^\S+@\S+\.\S+$/.test(email)||(!this.session&&!/^\d{6,10}$/.test(code)))throw Error('Проверьте почту и одноразовый код');
    if(password!==repeat||password.length<12||password.length>72)throw Error('Пароли должны совпадать и содержать 12–72 символа');
    if(this.session&&this.session.email!==email)throw Error('Завершите текущую активацию или обновите страницу');
    if(!this.session){
      const r=await this.call('/verify','POST',{email,token:code,type:this.mode});if(!r.ok)throw Error(r.status===429?'Слишком много попыток. Попробуйте позже.':r.status===400||r.status===403?'Неверная почта или код. Проверьте самый свежий код; при необходимости запросите новый.':'Сервер не подтвердил код. Повторите позже.');
      const data=await this.json(r);if(!data.access_token||data.user?.email?.toLowerCase()!==email)throw Error('Не удалось подтвердить учётную запись');
      this.session={access:data.access_token,email};
    }
    progress('Код принят. Устанавливаем пароль… Не закрывайте страницу.');
    const r=await this.call('/user','PUT',{password},this.session.access);
    if(!r.ok)throw Error('Не удалось подтвердить установку пароля. Проверьте пароль и повторите без перезагрузки.');
    const result=await this.json(r);const user=result?.user??result;if(!user?.id||user.email?.toLowerCase()!==email)throw Error('Сервер не подтвердил установку пароля. Не закрывайте страницу и повторите.');
    try{await this.call('/logout','POST',undefined,this.session.access);}catch{}finally{this.session=null;}
  }
}

// Supabase's native recovery email opens this page with an ephemeral session in the URL fragment.
// Only a short-lived access credential may be retained by the current browser history entry.
// Never retain refresh tokens, passwords, or service keys.
export function readRecoveryFragment(hash,expected='recovery'){
  if(!hash||hash==='#')return null;
  const p=new URLSearchParams(hash.replace(/^#/,''));
  if(p.has('error')||p.has('error_code'))throw Error('Ссылка недействительна или истекла. Запросите новое письмо.');
  const fields=['type','access_token','token_type','expires_in'];
  if(fields.some(k=>p.getAll(k).length!==1)||!['invite','recovery'].includes(expected)||p.get('type')!==expected||p.get('token_type').toLowerCase()!=='bearer')throw Error('Это не ссылка восстановления. Запросите новое письмо.');
  const access=p.get('access_token'),ttl=Number(p.get('expires_in'));
  if(access.length>16384||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(access)||!Number.isFinite(ttl)||ttl<=0)throw Error('Ссылка недействительна или истекла. Запросите новое письмо.');
  return {access};
}

export class LinkRecovery{
  #access;#identity=null;#busy=false;#api;
  constructor(config,access,fetcher){
    this.#api=new Activation(config,fetcher,'recovery');
    this.#access=access;
  }
  async identify(){
    if(!this.#access||this.#busy)throw Error('Ссылка недоступна. Запросите новое письмо.');
    this.#busy=true;
    try{
      const r=await this.#api.call('/user','GET',undefined,this.#access);
      if(!r.ok)throw Error('Ссылка недействительна или истекла. Запросите новое письмо.');
      const u=await this.#api.json(r);
      if(!u?.id||!u.email_confirmed_at||!/^\S+@\S+\.\S+$/.test(u.email??''))throw Error('Не удалось подтвердить учётную запись.');
      this.#identity={id:u.id,email:u.email.toLowerCase()};
      return u.email;
    }catch{this.#access=null;this.#identity=null;throw Error('Не удалось подтвердить свежую ссылку. Запросите новое письмо.');}
    finally{this.#busy=false;}
  }
  async setPassword(password,repeat){
    if(!this.#access||!this.#identity||this.#busy)throw Error('Ссылка недоступна. Запросите новое письмо.');
    if(typeof password!=='string'||password!==repeat||password.length<12||new TextEncoder().encode(password).length>72)throw Error('Пароли должны совпадать: от 12 символов, до 72 байт.');
    this.#busy=true;
    let r;
    try{
      try{r=await this.#api.call('/user','PUT',{password},this.#access);}
      catch{this.#access=null;this.#identity=null;throw Error('Связь прервана. Попробуйте войти с новым паролем; если не получится, запросите новое письмо.');}
      if(!r.ok){
        if(r.status===400||r.status===422)throw Error('Сервер отклонил пароль. Укажите другой пароль.');
        this.#access=null;this.#identity=null;throw Error('Не удалось подтвердить смену пароля. Запросите новое письмо.');
      }
      let u;
      try{const data=await this.#api.json(r);u=data?.user??data;}
      catch{this.#access=null;this.#identity=null;throw Error('Ответ прерван. Попробуйте войти с новым паролем.');}
      if(u?.id!==this.#identity.id||u.email?.toLowerCase()!==this.#identity.email){this.#access=null;this.#identity=null;throw Error('Не удалось подтвердить смену пароля. Попробуйте войти с новым паролем.');}
      try{await this.#api.call('/logout?scope=local','POST',undefined,this.#access);}catch{}
      finally{this.#access=null;this.#identity=null;}
    }finally{this.#busy=false;}
  }
}


const HISTORY_KIND='indetailing.recovery.v1';
export function clearRecoveryHistory(){return {kind:HISTORY_KIND};}
export function recoveryHistory(hash,prior,now=Date.now(),expected='recovery'){
 const blocked=error=>({active:true,state:clearRecoveryHistory(),error});
 if(hash){
  try{
   const parsed=readRecoveryFragment(hash,expected);
   if(!parsed)throw Error('Ссылка недействительна. Запросите новое письмо.');
   const p=new URLSearchParams(hash.replace(/^#/,''));
   const ttl=Math.min(Number(p.get('expires_in'))*1000,600000);
   const expiresAt=now+ttl;
   if(!Number.isFinite(expiresAt)||expiresAt<=now)throw Error('Ссылка истекла. Запросите новое письмо.');
   return {active:true,state:{kind:HISTORY_KIND,access:parsed.access,expiresAt,mode:expected}};
  }catch(err){return blocked(err.message);}
 }
 if(prior?.kind!==HISTORY_KIND)return {active:false};
 if((prior.mode??'recovery')!==expected||typeof prior.access!=='string'||prior.access.length>16384||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(prior.access)||!Number.isFinite(prior.expiresAt)||prior.expiresAt<=now||prior.expiresAt>now+600000)return blocked('Сессия восстановления завершена или истекла. Запросите новое письмо.');
 return {active:true,state:{kind:HISTORY_KIND,access:prior.access,expiresAt:prior.expiresAt}};
}
