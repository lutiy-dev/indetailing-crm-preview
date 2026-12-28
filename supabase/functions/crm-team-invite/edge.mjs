// Only the Edge runtime holds the privileged key. Never return it or auth data.
export function handler(env,fetcher=fetch) {
 const allowed='https://lutiy-dev.github.io', redirect=allowed+'/indetailing-crm-preview/activate/';
 const url=env.SUPABASE_URL, anon=env.SUPABASE_ANON_KEY, secret=env.SUPABASE_SERVICE_ROLE_KEY;
 const cors={'Access-Control-Allow-Origin':allowed,'Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Cache-Control':'no-store','Content-Type':'application/json','Vary':'Origin'};
 const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:cors});
 async function rpc(name,key,auth,p) {
  const res=await fetcher(url+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:key,Authorization:auth,'Content-Type':'application/json'},body:JSON.stringify({p})});
  return {res,body:await res.json().catch(()=>null)};
 }
 return async req=>{
  if(req.headers.get('origin')!==allowed)return reply({error:'ORIGIN_DENIED'},403);
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
  if(req.method!=='POST')return reply({error:'METHOD'},405);
  const auth=req.headers.get('authorization');
  if(!auth?.startsWith('Bearer ')||!url||!anon||!secret)return reply({error:'AUTH_REQUIRED'},401);
  let p;try{p=await req.json()}catch{return reply({error:'INVALID_INPUT'},400)}
  if(!p||p.confirm!==true||typeof p.email!=='string'||typeof p.label!=='string'||!['dispatcher','brigadier','employee'].includes(p.role))return reply({error:'INVALID_INPUT'},400);
  let ticket;
  try {
   // PostgREST authenticates the calling access token; begin verifies admin, validates and locks email.
   const result=await rpc('crm_team_invite_begin',anon,auth,{email:p.email,label:p.label,role:p.role,confirm:true});
   if(!result.res.ok)return reply({error:'INVITE_NOT_STARTED',message:'Проверьте роль, адрес, существующую учётку и лимит приглашений.'},result.res.status===401?401:result.res.status===403?403:409);
   ticket=result.body;if(!ticket?.id||!ticket?.email)return reply({error:'INVITE_NOT_STARTED'},502);
  }catch{return reply({error:'CHECK_HISTORY'},502)}
  async function finish(state,user_id) {return rpc('crm_team_invite_finish',secret,'Bearer '+secret,{id:ticket.id,state,user_id})}
  let response,data;
  try{
   response=await fetcher(url+'/auth/v1/admin/generate_link',{method:'POST',headers:{apikey:secret,Authorization:'Bearer '+secret,'Content-Type':'application/json'},body:JSON.stringify({type:'invite',email:ticket.email,data:{name:ticket.label},redirect_to:redirect})});
   data=await response.json().catch(()=>null);
   if(!response.ok){
    // No repeat automatically. An upstream timeout/5xx may already have created a user.
    const result=await finish(response.status===400||response.status===422||response.status===429?'FAILED':'UNCERTAIN');
    return reply({state:result.res.ok?result.body.state:'UNCERTAIN',message:'Создание приглашения не подтверждено. Проверьте историю.'});
   }
   const user=data?.user??data, info=data?.properties??data, code=String(info?.email_otp??'');if(!user?.id||user.email?.toLowerCase()!==ticket.email||info?.verification_type!=='invite'||!/^\d{6,10}$/.test(code)){await finish('UNCERTAIN');return reply({state:'UNCERTAIN'})}
   const result=await finish('PREPARED',user.id);
   if(!result.res.ok){try{await finish('UNCERTAIN')}catch{}return reply({state:'UNCERTAIN',message:'Проверьте историю перед повтором.'})}
   return reply({state:'PREPARED',id:ticket.id,email:ticket.email,label:ticket.label,role:ticket.role,code,activationUrl:redirect});
  }catch{try{await finish('UNCERTAIN')}catch{}return reply({state:'UNCERTAIN',message:'Проверьте историю перед повтором.'})}
 }
}
