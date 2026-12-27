import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
const load=async path=>import('data:text/javascript;base64,'+Buffer.from(await readFile(new URL(path,import.meta.url))).toString('base64'));
const {createPasskeyLab,isPasskeyAvailable,PASSKEY_LAB_ENABLED,LAB_ORIGIN,LAB_RP_ID}=await load('./passkey-lab.js');
const {CrmClient}=await load('./api.js');
assert.equal(PASSKEY_LAB_ENABLED,false);
const uid='10000000-0000-0000-0000-000000000001',other='10000000-0000-0000-0000-000000000002',challenge='20000000-0000-0000-0000-000000000001';
let calls=[],mode='ok',ceremony=[],passkey,failMember=false,actualUid=uid,factors=[],keys=[],deletes=0;
const config={url:'https://synthetic.example.invalid',publishableKey:'sb_publishable_fake'},store=new Map();
const storage={setItem:(k,v)=>store.set(k,v),getItem:k=>store.get(k),removeItem:k=>store.delete(k)};
function fake(method,url,options){const path=url.replace(config.url,'');calls.push({path,method,headers:options.headers,body:options.body&&JSON.parse(options.body),cache:options.cache});let data={};let status=200;
 if(path.endsWith('/options')){data={challenge_id:challenge,expires_at:Math.floor(Date.now()/1000)+60,options:path.includes('registration')?{rp:{id:mode==='wrongRp'?'wrong.example':LAB_RP_ID},challenge:'synthetic',user:{id:'fake'},authenticatorSelection:{}}:{rpId:mode==='wrongRp'?'wrong.example':LAB_RP_ID,challenge:'synthetic'}};if(mode==='disabled'){status=400;data={error_code:'passkey_disabled'}}if(mode==='expired')data.expires_at=0;}
 else if(path.endsWith('/authentication/verify')){data={access_token:'synthetic-access',refresh_token:'never-save-me',user:{id:uid}}}
 else if(path.endsWith('/registration/verify'))data={id:challenge};
 else if(path==='/auth/v1/user')data={id:actualUid,factors};
 else if(path==='/auth/v1/passkeys'&&method==='GET'){if(mode==='listRace')crm.token='other-session';if(mode==='listCancel')passkey.cancel();data=keys}
 else if(path.startsWith('/auth/v1/passkeys/')&&method==='DELETE'){if(mode==='serverDeny'){data={error_code:'insufficient_aal'};status=403}else {deletes++;keys=keys.filter(k=>k.id!==path.split('/').pop());return new Response(null,{status:204})}}
 else if(path.startsWith('/rest/v1/crm_admins'))data=failMember?[]:[{user_id:uid}];
 else throw Error('unexpected network request '+path);
 return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
}
const fetcher=async(url,o)=>fake(o.method,url,o);
class PK { static parseCreationOptionsFromJSON(o){return o}static parseRequestOptionsFromJSON(o){return o} toJSON(){return {id:'synthetic',type:'public-key',response:{test:'synthetic'}}}}
const env={PublicKeyCredential:PK,isSecureContext:true,location:{origin:LAB_ORIGIN},top:null,self:null,navigator:{credentials:{create:async o=>{ceremony.push(o);if(mode==='cancel')throw Object.assign(Error(),{name:'NotAllowedError'});if(mode==='logout'){passkey.cancel();crm.clear()}return new PK()},get:async o=>{ceremony.push(o);if(mode==='cancel')throw Object.assign(Error(),{name:'NotAllowedError'});if(mode==='race')crm.token='other-session';return new PK()}}}};
const crm=new CrmClient(config,fetcher,storage),makeClient=()=>new CrmClient(config,fetcher,null);
passkey=createPasskeyLab({crm,makeClient,env,enabled:true});
assert.ok(isPasskeyAvailable(env,true));assert.ok(!isPasskeyAvailable(env,false));assert.ok(!isPasskeyAvailable({...env,location:{origin:'https://wrong.example'}},true));assert.ok(!isPasskeyAvailable({...env,top:{}},true));
await assert.rejects(createPasskeyLab({crm,makeClient,env}).signIn());assert.equal(calls.length,0);
await assert.rejects(passkey.register());assert.equal(calls.length,0);
await passkey.signIn({remember:true});assert.equal(crm.token,'synthetic-access');assert.deepEqual([...store.values()],['synthetic-access']);assert.deepEqual(calls.map(x=>x.path),['/auth/v1/passkeys/authentication/options','/auth/v1/passkeys/authentication/verify','/auth/v1/user','/rest/v1/crm_admins?select=user_id']);assert.equal(calls[0].headers.Authorization,undefined);assert.equal(calls[0].headers['X-Supabase-Api-Version'],'2024-01-01');assert.equal(calls[0].cache,'no-store');assert.equal(calls[1].body.challenge_id,challenge);assert.equal(ceremony[0].publicKey.userVerification,'required');
calls=[];ceremony=[];assert.equal(await passkey.register(),true);assert.deepEqual(calls.map(x=>x.path),['/auth/v1/user','/rest/v1/crm_admins?select=user_id','/auth/v1/passkeys/registration/options','/rest/v1/crm_admins?select=user_id','/auth/v1/passkeys/registration/verify']);assert.equal(calls[2].headers.Authorization,'Bearer synthetic-access');assert.equal(ceremony[0].publicKey.authenticatorSelection.userVerification,'required');
mode='logout';calls=[];await assert.rejects(passkey.register());assert.ok(!calls.some(x=>x.path.endsWith('/registration/verify')));assert.equal(crm.token,null);
for(const problem of ['wrongRp','disabled','expired','cancel']){mode=problem;calls=[];await assert.rejects(passkey.signIn());assert.ok(!calls.some(x=>x.path.endsWith('/authentication/verify')));assert.equal(crm.token,null)}
mode='ok';failMember=true;await assert.rejects(passkey.signIn({remember:true}));assert.equal(crm.token,null);assert.equal(store.size,0);
failMember=false;actualUid=other;await assert.rejects(passkey.signIn());assert.equal(crm.token,null);
actualUid=uid;mode='race';await assert.rejects(passkey.signIn());assert.equal(crm.token,'other-session');crm.clear();
mode='ok';await passkey.signIn();assert.equal(crm.token,'synthetic-access');assert.equal(store.size,0);
const key1='30000000-0000-0000-0000-000000000001',key2='30000000-0000-0000-0000-000000000002',foreign='30000000-0000-0000-0000-000000000003';
const entry=id=>({id,friendly_name:'LAB Device',created_at:'2026-12-27T00:00:00Z',credential_id:'SHOULD_NEVER_RETURN'});
keys=[entry(key1),entry(key2)];calls=[];
const listed=await passkey.list();assert.deepEqual(listed.map(k=>k.id),[key1,key2]);assert.equal(listed[0].friendly_name,'LAB Device');assert.ok(!('credential_id' in listed[0]));
assert.deepEqual(calls.map(x=>x.path),['/auth/v1/user','/rest/v1/crm_admins?select=user_id','/auth/v1/passkeys']);
assert.equal(calls[2].headers.Authorization,'Bearer synthetic-access');assert.equal(deletes,0);
calls=[];await assert.rejects(passkey.revoke({id:key1,confirmed:false,typed:'REVOKE '+key1}));await assert.rejects(passkey.revoke({id:key1,confirmed:true,typed:'wrong'}));assert.equal(calls.length,0);
await assert.rejects(passkey.revoke({id:foreign,confirmed:true,typed:'REVOKE '+foreign}));assert.equal(deletes,0);
mode='listCancel';await assert.rejects(passkey.revoke({id:key1,confirmed:true,typed:'REVOKE '+key1}));assert.equal(deletes,0);
mode='listRace';await assert.rejects(passkey.revoke({id:key1,confirmed:true,typed:'REVOKE '+key1}));assert.equal(deletes,0);crm.token='synthetic-access';
mode='ok';factors=[{factor_type:'webauthn',status:'verified'}];await assert.rejects(passkey.revoke({id:key1,confirmed:true,typed:'REVOKE '+key1}));assert.equal(deletes,0);factors=[];
mode='serverDeny';await assert.rejects(passkey.revoke({id:key1,confirmed:true,typed:'REVOKE '+key1}));assert.equal(deletes,0);mode='ok';
const remaining=await passkey.revoke({id:key1,confirmed:true,typed:'REVOKE '+key1});assert.equal(deletes,1);assert.deepEqual(remaining.map(k=>k.id),[key2]);assert.equal(crm.token,'synthetic-access');assert.ok(calls.some(x=>x.path==='/auth/v1/passkeys/'+key1&&x.method==='DELETE'&&x.body===undefined));
assert.ok(!calls.some(x=>x.path.includes('/factors/')||x.path.includes('/admin/')));
await assert.rejects(passkey.revoke({id:key1,confirmed:true,typed:'REVOKE '+key1}));assert.equal(deletes,1);
crm.clear();calls=[];await assert.rejects(passkey.list());assert.equal(calls.length,0);
console.log('PASS: list own names/dates only, cancellation, stale session, wrong key, MFA guard, AAL deny, no auto-delete, exact own DELETE 204 and absence verified, password unaffected');
console.log('PASS: disabled/unsupported, pinned RP, exact endpoints, no refresh retention, staged verified user + membership, authenticated registration, cancel/logout, expired/disabled, denied and race/fallback');
