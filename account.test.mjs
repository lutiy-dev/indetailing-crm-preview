import test from 'node:test';import assert from 'node:assert/strict';
import * as account from './api.js';
import {CrmClient} from './api.js';
const config={url:'https://fixture.invalid',publishableKey:'sb_publishable_fixture'};
const user={id:'self',email:'own@example.invalid',email_confirmed_at:'2026-01-01T00:00:00Z'};
const old='OldPassword123!', next='NewPassword123!';
function fixture({badCurrent=false,other=false,badUpdate=false,network=false,switchSession=false}={}){
 const calls=[];let crm;const fetcher=async(url,o)=>{const path=new URL(url).pathname,body=o.body?JSON.parse(o.body):null,token=o.headers.Authorization;calls.push({path,method:o.method,body,token,query:new URL(url).search});
 if(path==='/auth/v1/user'&&o.method==='GET')return Response.json(user);
 if(path==='/auth/v1/token'){if(badCurrent)return Response.json({}, {status:400});if(switchSession)crm.clear();return Response.json({access_token:'fresh',user:other?{id:'OTHER',email:user.email}:user});}
 if(path==='/auth/v1/user'&&o.method==='PUT'){if(network)throw Error('simulated network');if(badUpdate)return Response.json({}, {status:422});return Response.json(user)}
 if(path==='/auth/v1/logout')return new Response(null,{status:204});throw Error('unexpected')};
 const storage=new Map();crm=new CrmClient(config,fetcher,{setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k),removeItem:k=>storage.delete(k)});crm.token='original';crm.user=user;crm.remember();return {crm,calls,storage};
}
const change=(f,over={})=>f.crm.changeOwnPassword(old,next,next,...Object.values(over));
test('self password change validates current credentials, uses fresh token, then clears current session',async()=>{const f=fixture();await f.crm.changeOwnPassword(old,next,next);assert.deepEqual(f.calls.filter(x=>x.method==='PUT'),[{path:'/auth/v1/user',method:'PUT',body:{password:next},token:'Bearer fresh',query:''}]);assert.equal(f.calls.find(x=>x.path==='/auth/v1/token').body.email,user.email);assert.equal(f.crm.token,null);assert.equal(f.storage.size,0)});
test('invalid current password never writes and preserves logged-in session',async()=>{const f=fixture({badCurrent:true});await assert.rejects(f.crm.changeOwnPassword(old,next,next));assert.equal(f.calls.filter(x=>x.method==='PUT').length,0);assert.equal(f.crm.token,'original')});
test('cannot change another identity even on anomalous token response',async()=>{const f=fixture({other:true});await assert.rejects(f.crm.changeOwnPassword(old,next,next));assert.equal(f.calls.filter(x=>x.method==='PUT').length,0)});
test('invalid confirmation and oversized byte length send no requests',async()=>{const f=fixture();await assert.rejects(f.crm.changeOwnPassword(old,next,'mismatch'));await assert.rejects(f.crm.changeOwnPassword(old,'я'.repeat(40),'я'.repeat(40)));assert.equal(f.calls.length,0)});
test('server rejects update: do not claim success, retain original session',async()=>{const f=fixture({badUpdate:true});await assert.rejects(f.crm.changeOwnPassword(old,next,next));assert.equal(f.crm.token,'original')});
test('uncertain network result clears local session to prevent blind retry',async()=>{const f=fixture({network:true});await assert.rejects(f.crm.changeOwnPassword(old,next,next),/не удалось подтвердить/i);assert.equal(f.crm.token,null)});
test('logout during reauth aborts password mutation',async()=>{const f=fixture({switchSession:true});await assert.rejects(f.crm.changeOwnPassword(old,next,next));assert.equal(f.calls.filter(x=>x.method==='PUT').length,0)});
