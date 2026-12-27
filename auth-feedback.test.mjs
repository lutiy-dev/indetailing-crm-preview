import test from 'node:test';
import assert from 'node:assert/strict';
import {Activation} from './activate/activation.js';
import {CrmClient} from './api.js';
const cfg={url:'https://fixture.invalid',publishableKey:'sb_publishable_fake'},mail='fixture@example.invalid',p='FakePassword1234',code='12345678';
const status=(n,obj)=>new Response(obj===undefined?null:JSON.stringify(obj),{status:n,headers:{'content-type':'application/json'}});
test('recovery uses correct OTP type and confirms chosen password before success',async()=>{const requests=[],steps=[];
 const a=new Activation(cfg,async(url,o)=>{requests.push([url,JSON.parse(o.body??'null')]);if(url.endsWith('/verify'))return status(200,{access_token:'synthetic',user:{email:mail}});if(url.endsWith('/user'))return status(200,{id:'fixture',email:mail});return status(200)},'recovery');
 await a.activate(mail,code,p,p,s=>steps.push(s));assert.equal(requests[0][1].type,'recovery');assert.equal(requests[1][1].password,p);assert.ok(steps.some(s=>s.includes('Код принят')));assert.equal(a.session,null)
});
test('failed connection is actionable and does not fabricate success',async()=>{const a=new Activation(cfg,async()=>{throw new TypeError('Load failed')});await assert.rejects(a.activate(mail,code,p,p),/Нет связи с сервером/);assert.equal(a.session,null)});
test('verify accepted / password connection failure retains only scoped in-memory session for retry',async()=>{let calls=0;
 const a=new Activation(cfg,async(url)=>{calls++;if(url.endsWith('/verify'))return status(200,{access_token:'synthetic',user:{email:mail}});if(calls===2)throw new TypeError('Load failed');if(url.endsWith('/user'))return status(200,{id:'fixture',email:mail});return status(200)});
 await assert.rejects(a.activate(mail,code,p,p),/Нет связи с сервером/);assert.equal(a.session.email,mail);await a.activate(mail,code,p,p);assert.equal(calls,4);assert.equal(a.session,null);
});
test('password verification mismatch does not send anything',async()=>{const a=new Activation(cfg,async()=>{throw Error('must not fetch')});await assert.rejects(a.activate(mail,code,p,p+'x'),/Пароли должны совпадать/)});
test('login transport uses cancellable signal and explicit cross-origin credentials omit',async()=>{const c=new CrmClient(cfg,async(url,o)=>{assert.equal(o.credentials,'omit');assert.ok(o.signal);return status(400)});await assert.rejects(c.signIn(mail,p),/Неверная почта или пароль/)});
