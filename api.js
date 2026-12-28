export const services={countertop:'Столешницы',window:'Подоконники',glass:'Стекло',furniture:'Мебель',cleaning:'Клининг',partner:'Партнёрство'};
export const statuses={NEW:'Новая',CONTACTED:'Связались',QUOTE:'Смета',APPROVED:'Согласована',IN_PROGRESS:'В работе',COMPLETE:'Завершена',LOST:'Отказ'};
export function validateLead(x){
  const txt=(v,m)=>{let s=String(v??'').trim();if(s.length>m)throw Error('Слишком длинное значение');return s};
  const client_name=txt(x.client_name,120),phone=txt(x.phone,32).replace(/[\s()-]/g,'');
  if(!client_name||!/^\+[1-9][0-9]{7,14}$/.test(phone)||!Object.hasOwn(services,x.service)||x.consent!==true)throw Error('Проверьте имя, телефон, услугу и согласие');
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x.request_id))throw Error('Некорректный ID');
  const dim=v=>{if(v===''||v==null)return null;let n=Number(v);if(!Number.isFinite(n)||n<0.1||n>100000)throw Error('Проверьте размеры');return n};
  return {request_id:x.request_id,client_name,phone,service:x.service,material:txt(x.material,120),length_cm:dim(x.length_cm),width_cm:dim(x.width_cm),consent:true,source:'LAB'};
}
export class CrmClient{
 constructor(config,fetcher=(...args)=>globalThis.fetch(...args),storage=null){if(!config.url.startsWith('https://')||!config.publishableKey.startsWith('sb_publishable_'))throw Error('Некорректная конфигурация');this.base=config.url.replace(/\/$/,'');this.key=config.publishableKey;this.fetcher=fetcher;this.storage=storage;this.token=null;this.user=null;this.sessionSaved=false;this.restoreReason=''}
 clear(){this.token=null;this.user=null;this.sessionSaved=false;try{this.storage?.removeItem('indetailing.crm.access.v1')}catch{}}
 remember(){try{this.storage?.setItem('indetailing.crm.access.v1',this.token);this.sessionSaved=this.storage?.getItem('indetailing.crm.access.v1')===this.token}catch{this.sessionSaved=false}return this.sessionSaved}
 async verifyMember(){const rows=await this.request('/rest/v1/crm_admins?select=user_id');if(rows.length!==1||rows[0].user_id!==this.user.id){const e=Error('Нет доступа администратора');e.code='MEMBERSHIP';throw e}}
 async restore(){this.restoreReason='';let t;try{t=this.storage?.getItem('indetailing.crm.access.v1')}catch{this.restoreReason='storage';return false}if(!t)return false;this.token=t;try{const result=await this.request('/auth/v1/user');this.user=result?.user??result;if(!this.user?.id){const e=Error('Нет сессии');e.code='MEMBERSHIP';throw e}await this.verifyMember();this.sessionSaved=true;return true}catch(e){if(e.code==='NETWORK'||e.status===429||e.status>=500){this.token=null;this.user=null;this.sessionSaved=false;this.restoreReason='network'}else{this.clear();this.restoreReason='expired'}return false}}
 async request(path,method='GET',body,prefer,auth=true){if(auth&&!this.token)throw Error('Войдите в систему');let headers={apikey:this.key,'Content-Type':'application/json'};if(auth)headers.Authorization='Bearer '+this.token;if(prefer)headers.Prefer=prefer;let r;const controller=typeof AbortController==='function'?new AbortController():null,timer=controller?setTimeout(()=>controller.abort(),15000):null;try{r=await this.fetcher(this.base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'omit',signal:controller?.signal})}catch{const e=Error('Нет связи с сервером. Проверьте подключение и повторите.');e.code='NETWORK';throw e}finally{if(timer!==null)clearTimeout(timer)}if(!r.ok){if(r.status===401&&auth)this.clear();const e=Error((r.status===400&&!auth&&path.startsWith('/auth/v1/token'))?'Неверная почта или пароль. Для первого входа активируйте учётную запись.':r.status===429?'Слишком много попыток. Попробуйте позже.':r.status===401?'Не удалось подтвердить вход':r.status===403?'Недостаточно прав':r.status===409?'Конфликт данных':'Ошибка сервера '+r.status);e.status=r.status;throw e}let raw;try{raw=await r.text()}catch{const e=Error('Ответ сервера прерван. Проверьте подключение и повторите.');e.code='NETWORK';throw e}return raw?JSON.parse(raw):null}
 async photoBlob(path,method='GET',body){
  const uid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  if(!this.token||!new RegExp('^'+uid+'/'+uid+'/'+uid+'\\.jpg$','i').test(path)||!['GET','POST'].includes(method))throw Error('Нет доступа к фотоотчёту');
  if(method==='POST'&&(!(body instanceof Blob)||body.type!=='image/jpeg'||body.size>2097152||body.size<1))throw Error('Некорректное изображение');
  const headers={apikey:this.key,Authorization:'Bearer '+this.token};if(method==='POST'){headers['Content-Type']='image/jpeg';headers['x-upsert']='false';headers['cache-control']='no-store';}
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);let response;
  try{response=await this.fetcher(this.base+'/storage/v1/object/'+(method==='GET'?'authenticated/':'')+'crm-team-reports-lab/'+path,{method,headers,body:method==='POST'?body:undefined,cache:'no-store',credentials:'omit',signal:controller.signal});}
  catch{throw Error('Не удалось связаться с хранилищем. Повторите.')}finally{clearTimeout(timer)}
  if(!response.ok){if(response.status===401)this.clear();throw Error(response.status===401||response.status===403?'Доступ к фотографии ограничен.':'Хранилище: ошибка '+response.status)}
  if(method==='GET'){const blob=await response.blob();if(blob.size>2097152||blob.size<1)throw Error('Некорректный размер фотографии');return blob}
  return true;
 }
 async signIn(email,password,remember=true){this.clear();const r=await this.request('/auth/v1/token?grant_type=password','POST',{email,password},null,false);if(!r?.access_token||!r?.user?.id)throw Error('Нет сессии');this.token=r.access_token;this.user=r.user;try{await this.verifyMember();if(remember)this.remember()}catch(e){this.clear();throw e}return this.user}
 async changeOwnPassword(current,password,repeat){
  if(!this.token||!this.user?.id||!this.user?.email)throw Error('Войдите в свою учётную запись');
  if(typeof current!=='string'||!current||typeof password!=='string'||password.length<12||new TextEncoder().encode(password).length>72||password!==repeat||password===current)throw Error('Введите текущий пароль и новый пароль от 12 символов (до 72 байт), затем повторите новый пароль.');
  const originalToken=this.token,uid=this.user.id,active=()=>this.token===originalToken&&this.user?.id===uid;
  const original=await this.request('/auth/v1/user');
  const own=original?.user??original;
  if(!active()||own?.id!==uid||own.email!==this.user.email||!own.email_confirmed_at)throw Error('Не удалось подтвердить свою учётную запись. Войдите снова.');
  const fresh=new CrmClient({url:this.base,publishableKey:this.key},this.fetcher,null);
  try{
   const login=await fresh.request('/auth/v1/token?grant_type=password','POST',{email:own.email,password:current},undefined,false);
   if(login?.access_token)fresh.token=login.access_token;
   if(!fresh.token||login?.user?.id!==uid||login.user.email!==own.email||!active())throw Error('Не удалось подтвердить текущую учётную запись.');
   fresh.user=login.user;
   const check=await fresh.request('/auth/v1/user');
   const verified=check?.user??check;
   if(verified?.id!==uid||verified.email!==own.email||!active())throw Error('Сессия изменилась. Войдите снова.');
   let result;
   try{result=await fresh.request('/auth/v1/user','PUT',{password});}
   catch(e){
    if(e.code==='NETWORK'||!e.status||e.status>=500){if(active())this.clear();throw Error('Не удалось подтвердить смену пароля. Попробуйте войти с новым паролем; если не получится, воспользуйтесь восстановлением.');}
    if(e.status===400||e.status===422)throw Error('Сервер не принял новый пароль. Попробуйте более сложный пароль.');
    throw e;
   }
   const updated=result?.user??result;
   if(updated?.id!==uid||updated.email!==own.email){if(active())this.clear();throw Error('Не удалось подтвердить смену пароля. Войдите снова с новым паролем.');}
   if(active()){try{await this.request('/auth/v1/logout?scope=local','POST')}catch{}finally{if(active())this.clear()}}
   return true;
  }finally{
   if(fresh.token){try{await fresh.request('/auth/v1/logout?scope=local','POST')}catch{}finally{fresh.clear()}}
  }
 }
 async signOut(){try{this.storage?.removeItem('indetailing.crm.access.v1')}catch{}this.sessionSaved=false;try{if(this.token)await this.request('/auth/v1/logout','POST')}finally{this.clear()}}
 async customers(){return this.request('/rest/v1/crm_customers?select=customer_id,phone,client_name,created_at,last_contact_at&order=last_contact_at.desc&limit=200')}
 async history(phone){return this.request('/rest/v1/crm_leads?select=*&phone=eq.'+encodeURIComponent(phone)+'&order=created_at.desc&limit=200')}
 async activity(){return this.request('/rest/v1/crm_activity?select=event_id,occurred_at,actor_name,action,request_id,from_status,to_status&order=event_id.desc&limit=200')}
 async list(){return this.request('/rest/v1/crm_leads?select=*&order=created_at.desc&limit=200')}
 async create(x){const p=validateLead(x);await this.request('/rest/v1/crm_leads?on_conflict=request_id','POST',p,'resolution=ignore-duplicates,return=minimal');const rows=await this.request('/rest/v1/crm_leads?select=*&request_id=eq.'+encodeURIComponent(p.request_id));if(rows.length!==1)throw Error('Сохранение не подтверждено');for(let k of Object.keys(p))if(rows[0][k]!==p[k])throw Error('Конфликт повторной заявки');return rows[0]}
 async update(id,status,note,expected){if(!expected)throw Error('Обновите карточку перед изменением');if(!Object.hasOwn(statuses,status)||String(note).length>2000)throw Error('Проверьте статус или комментарий');let rows=await this.request('/rest/v1/crm_leads?request_id=eq.'+encodeURIComponent(id)+'&updated_at=eq.'+encodeURIComponent(expected),'PATCH',{status,note:String(note)},'return=representation');if(rows.length!==1)throw Error('Заявка уже изменена или недоступна. Обновите список.');return rows[0]}
}
