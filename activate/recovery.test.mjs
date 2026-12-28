import test from 'node:test';
import assert from 'node:assert/strict';
import * as auth from './activation.js';
const config={url:'https://fixture.invalid',publishableKey:'sb_publishable_fixture'};
const user={id:'fixture-id',email:'own@example.invalid',email_confirmed_at:'2026-01-01T00:00:00Z'};
const fragment='#access_token=aaa.bbb.ccc&token_type=bearer&expires_in=3600&refresh_token=ignored&type=recovery';
test('valid recovery callback yields only transient access token',()=>assert.deepEqual(auth.readRecoveryFragment(fragment),{access:'aaa.bbb.ccc'}));
test('no fragment leaves normal code mode',()=>assert.equal(auth.readRecoveryFragment(''),null));
test('reject other auth flows and expiry or duplicate fields',()=>{
 for(const bad of ['#error=access_denied&error_code=otp_expired',fragment.replace('type=recovery','type=invite'),fragment+'&access_token=other.token.here','#type=recovery&access_token=not-a-jwt',fragment.replace('expires_in=3600','expires_in=0')]) assert.throws(()=>auth.readRecoveryFragment(bad));
});
function fixture({getStatus=200,updateStatus=200,mismatch=false,network=false}={}){
 const calls=[];const fetcher=async(url,o)=>{const u=new URL(url); calls.push({path:u.pathname,method:o.method,body:o.body?JSON.parse(o.body):undefined,auth:o.headers.Authorization,query:u.search});
 if(o.method==='GET')return Response.json(getStatus===200?user:{},{status:getStatus});
 if(o.method==='PUT'){if(network)throw Error('fixture network');return Response.json(mismatch?{...user,id:'other'}:user,{status:updateStatus});}
 if(u.pathname.endsWith('/logout'))return new Response(null,{status:204});
 throw Error('unexpected');};
 return {calls,flow:()=>new auth.LinkRecovery(config,'aaa.bbb.ccc',fetcher)};
}
test('checks identity then updates own password and logs out only local session',async()=>{
 const {calls,flow}=fixture();const f=flow();assert.equal(await f.identify(),user.email);
 await f.setPassword('NewPassword123!','NewPassword123!');
 assert.deepEqual(calls.map(x=>[x.path,x.method,x.body,x.query]),[
 ['/auth/v1/user','GET',undefined,''],['/auth/v1/user','PUT',{password:'NewPassword123!'},''],['/auth/v1/logout','POST',undefined,'?scope=local']]);
 assert.ok(calls.every(x=>x.auth==='Bearer aaa.bbb.ccc'));
 await assert.rejects(f.setPassword('NewPassword123!','NewPassword123!'));
 assert.equal(calls.length,3);
});
test('expired session or wrong account cannot update',async()=>{const {calls,flow}=fixture({getStatus:401});const f=flow();await assert.rejects(f.identify());await assert.rejects(f.setPassword('NewPassword123!','NewPassword123!'));assert.equal(calls.length,1);});
test('bad password never updates',async()=>{const {calls,flow}=fixture();const f=flow();await f.identify();for(const [a,b] of [['short','short'],['NewPassword123!','Different123!'],['а'.repeat(37),'а'.repeat(37)]])await assert.rejects(f.setPassword(a,b));assert.equal(calls.length,1);});
test('wrong response or uncertain write cannot replay',async()=>{for(const opts of [{mismatch:true},{network:true}]){const {calls,flow}=fixture(opts);const f=flow();await f.identify();await assert.rejects(f.setPassword('NewPassword123!','NewPassword123!'));await assert.rejects(f.setPassword('NewPassword123!','NewPassword123!'));assert.equal(calls.filter(x=>x.method==='PUT').length,1);}});
test('normal numeric recovery still invokes server verify then update',async()=>{const calls=[];const a=new auth.Activation(config,async(url,o)=>{const p=new URL(url).pathname;calls.push([p,o.method,JSON.parse(o.body||'null')]);if(p.endsWith('/verify'))return Response.json({access_token:'fixture-token',user});if(p.endsWith('/user'))return Response.json(user);return new Response(null,{status:204});},'recovery');await a.activate(user.email,'123456','NewPassword123!','NewPassword123!');assert.equal(calls[0][2].type,'recovery');assert.equal(calls[1][1],'PUT');});
