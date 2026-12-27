// Experimental LAB passkey adapter. Disabled until explicit separate enable/release gate.
// REST wire contract pinned against supabase-js v2.105.0 GoTrueClient.ts + fetch.ts.
export const PASSKEY_LAB_ENABLED=false;
export const LAB_ORIGIN='https://lutiy-dev.github.io';
export const LAB_RP_ID='lutiy-dev.github.io';
const prefix='/auth/v1/passkeys';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isPasskeyAvailable(env=globalThis,enabled=PASSKEY_LAB_ENABLED){
 const pk=env.PublicKeyCredential;return enabled===true&&env.isSecureContext===true&&env.location?.origin===LAB_ORIGIN&&env.top===env.self&&typeof pk?.parseCreationOptionsFromJSON==='function'&&typeof pk?.parseRequestOptionsFromJSON==='function'&&typeof pk?.prototype?.toJSON==='function'&&typeof env.navigator?.credentials?.create==='function'&&typeof env.navigator?.credentials?.get==='function';
}
function fail(message){throw Error(message)}
function errorText(code,status){
 if(code==='passkey_disabled')return 'Ключи входа ещё отключены на сервере LAB. Войдите паролем.';
 if(code==='webauthn_challenge_expired'||code==='webauthn_challenge_not_found')return 'Запрос истёк. Повторите вход с ключом.';
 if(code==='captcha_failed')return 'Сервер требует проверку CAPTCHA. Используйте обычный вход.';
 if(code==='insufficient_aal'||status===403)return 'Сервер требует дополнительные полномочия. MFA не изменена; используйте штатный доступ.';
 if(status===429)return 'Слишком много попыток. Попробуйте позже или войдите паролем.';
 return 'Проверка ключа не завершена. Можно войти паролем.';
}
export function createPasskeyLab({crm,makeClient,env=globalThis,enabled=PASSKEY_LAB_ENABLED}){
 let active=null;
 const available=()=>isPasskeyAvailable(env,enabled);
 const cancel=()=>{active?.abort()};
 function live(signal){if(signal.aborted)fail('Операция отменена')}
 function begin(){if(!available())fail('Ключ входа недоступен. Используйте пароль.');if(active)fail('Дождитесь окончания операции');active=new AbortController();return active}
 async function request(method,path,body,signal,token=null){
  live(signal);const headers={apikey:crm.key,'Content-Type':'application/json','X-Supabase-Api-Version':'2024-01-01'};if(token)headers.Authorization='Bearer '+token;
  let r;try{r=await crm.fetcher(crm.base+prefix+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'omit',redirect:'error',signal})}catch(e){if(signal.aborted)fail('Операция отменена');fail('Нет связи для проверки ключа. Используйте пароль.')}
  live(signal);if(method==='DELETE'&&r.status===204)return null;let data;try{data=await r.json()}catch{fail('Ответ сервера прерван. Можно войти паролем.')}
  live(signal);if(!r.ok)fail(errorText(data?.error_code,r.status));if(method==='DELETE')fail('Сервер не подтвердил отзыв ключа');return data;
 }
 const post=(name,body,signal,token=null)=>request('POST','/'+name,body,signal,token);
 async function ceremony(kind,signal,token=null){
  const registration=kind==='registration';const options=await post(kind+'/options',registration?{}:{gotrue_meta_security:{}},signal,token);
  const o=options?.options;if(!uuid.test(options?.challenge_id??'')||!o||!Number.isFinite(options.expires_at)||options.expires_at*1000<=Date.now()||(registration?o.rp?.id:o.rpId)!==LAB_RP_ID)fail('Сервер вернул недействительный LAB-запрос ключа');
  const pk=env.PublicKeyCredential;
  // Request device user verification locally. Supabase server currently uses preferred;
  // this is not server-enforced MFA or a replacement for admin authorization.
  const input=registration?{...o,authenticatorSelection:{...o.authenticatorSelection,userVerification:'required'}}:{...o,userVerification:'required'};
  const publicKey=registration?pk.parseCreationOptionsFromJSON(input):pk.parseRequestOptionsFromJSON(input);
  let credential;try{credential=await env.navigator.credentials[registration?'create':'get']({publicKey,signal})}catch(e){if(signal.aborted||e?.name==='NotAllowedError'||e?.name==='AbortError')fail('Операция отменена или недоступна. Можно войти паролем.');fail('Устройство не смогло подтвердить ключ. Используйте пароль.')}
  live(signal);if(!credential||typeof credential.toJSON!=='function')fail('Устройство не вернуло ключ');
  const serialized=credential.toJSON();if(serialized?.type!=='public-key'||typeof serialized.id!=='string'||!serialized.response)fail('Устройство вернуло недопустимый ответ');
  if(options.expires_at*1000<=Date.now())fail('Запрос истёк. Повторите.');
  return {challenge_id:options.challenge_id,credential:serialized};
 }
 async function signIn({remember=false,canCommit=()=>true}={}){
  const ctl=begin(),sig=ctl.signal;let staged;
  const timer=setTimeout(()=>ctl.abort(),180000);
  try{
   if(crm.token||crm.user)fail('Сначала завершите текущий вход');
   const body=await ceremony('authentication',sig);
   const answer=await post('authentication/verify',body,sig);
   if(typeof answer?.access_token!=='string'||!answer.access_token||answer.access_token.length>16384||!uuid.test(answer.user?.id??''))fail('Сессия не подтверждена');
   // No refresh token stored, no access token assigned to main client before both checks.
   staged=makeClient();staged.token=answer.access_token;
   const verified=await staged.request('/auth/v1/user');live(sig);
   const user=verified?.user??verified;if(user?.id!==answer.user.id)fail('Пользователь не подтверждён');
   staged.user=user;await staged.verifyMember();live(sig);
   if(!canCommit()||crm.token||crm.user)fail('Операция отменена: вход уже изменился');
   crm.clear();crm.token=staged.token;crm.user=user;if(remember===true)crm.remember();
   return user;
  }finally{clearTimeout(timer);staged?.clear();if(active===ctl)active=null}
 }
 async function register({canCommit=()=>true}={}){
  const ctl=begin(),sig=ctl.signal;const timer=setTimeout(()=>ctl.abort(),180000);
  const token=crm.token,uid=crm.user?.id;const stable=()=>{live(sig);if(!canCommit()||!token||!uid||crm.token!==token||crm.user?.id!==uid)fail('Сессия изменилась. Войдите снова.')};
  try{
   stable();const response=await crm.request('/auth/v1/user');stable();
   if((response?.user??response)?.id!==uid)fail('Пользователь не подтверждён');
   await crm.verifyMember();stable();
   const body=await ceremony('registration',sig,token);stable();
   // Check membership again immediately before committing credential registration.
   await crm.verifyMember();stable();
   const answer=await post('registration/verify',body,sig,token);stable();
   if(!uuid.test(answer?.id??''))fail('Сервер не подтвердил регистрацию');
   return true;
  }finally{clearTimeout(timer);if(active===ctl)active=null}
 }
 // Own passkeys only: pinned SDK GET /passkeys and DELETE /passkeys/{UUID}.
 // The official server returns a list classified as passkeys (not MFA factors).
 async function manage(work,{canCommit=()=>true}={}){
  const ctl=begin(),sig=ctl.signal,timer=setTimeout(()=>ctl.abort(),30000);
  const token=crm.token,uid=crm.user?.id;
  const stable=()=>{live(sig);if(!canCommit()||!token||!uuid.test(uid??'')||crm.token!==token||crm.user?.id!==uid)fail('Сессия изменилась. Войдите снова.')};
  async function check(){stable();const response=await crm.request('/auth/v1/user');stable();
   const user=response?.user??response;if(user?.id!==uid)fail('Пользователь не подтверждён');
   await crm.verifyMember();stable();return user;
  }
  async function own(){stable();const data=await request('GET','',undefined,sig,token);stable();
   if(!Array.isArray(data)||data.length>100)fail('Сервер вернул недоступный список ключей');
   const seen=new Set(),date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?v:null;
   return data.map(item=>{if(!uuid.test(item?.id??'')||seen.has(item.id)||!date(item.created_at))fail('Сервер вернул недопустимый ключ');seen.add(item.id);return {id:item.id,friendly_name:typeof item.friendly_name==='string'?item.friendly_name.slice(0,120):'Ключ доступа',created_at:date(item.created_at),last_used_at:date(item.last_used_at)}});
  }
  try{return await work({check,own,stable,sig,token})}finally{clearTimeout(timer);if(active===ctl)active=null}
 }
 async function list({canCommit=()=>true}={}){
  return manage(async c=>{await c.check();return c.own()},{canCommit});
 }
 async function revoke({id,confirmed=false,typed='',canCommit=()=>true}={}){
  if(!uuid.test(id??'')||confirmed!==true||typed!=='REVOKE '+id)fail('Подтвердите отзыв выбранного ключа');
  return manage(async c=>{
   const user=await c.check();
   // Current upstream stores passkeys separately from MFA factors; future consolidation
   // remains a documented TODO. Restrict destructive LAB tests to accounts without MFA factors.
   if(user.factors!=null&&(!Array.isArray(user.factors)||user.factors.length))fail('Учётная запись с MFA: отзыв в LAB заблокирован, факторы не меняются.');
   const keys=await c.own();if(!keys.some(k=>k.id===id))fail('Выбранный ключ уже недоступен');
   const latest=await c.check();if(latest.factors!=null&&(!Array.isArray(latest.factors)||latest.factors.length))fail('Учётная запись с MFA: отзыв в LAB заблокирован, факторы не меняются.');
   c.stable();
   await request('DELETE','/'+id,undefined,c.sig,c.token);c.stable();
   const remaining=await c.own();if(remaining.some(k=>k.id===id))fail('Отзыв не подтверждён. Обновите список.');
   return remaining;
  },{canCommit});
 }
 return {available,cancel,signIn,register,list,revoke};
}
