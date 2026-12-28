
import test from 'node:test';
import assert from 'node:assert/strict';
let runs=0;
function dom(hash,state){
 let removed=false;const el=()=>({value:'',disabled:false,focus(){},closest(){return {remove(){removed=true}}}});
 const elements={email:el(),code:el(),password:el(),repeat:el()};
 const message=el(),intro=el(),title=el(),button=el(),success=el(),show=el();
 const form={elements,querySelector(){return button},reset(){},hidden:false};
 const ids={activateForm:form,message,success,showPasswords:show,activationIntro:intro};
 globalThis.document={getElementById:k=>ids[k],querySelector:()=>title};
 globalThis.location={hash,search:'?mode=recovery',pathname:'/indetailing-crm-preview/activate/'};
 globalThis.history={state,replaceState(next,_,url){this.state=structuredClone(next);location.hash='';}};
 globalThis.fetch=async(url,o)=>new URL(url).pathname.endsWith('/logout')?new Response(null,{status:204}):Response.json({id:'fixture-id',email:'own@example.invalid',email_confirmed_at:'2026-01-01'});
 return {elements,button,form,message,intro,success,removed:()=>removed};
}
const nativeTimeout=globalThis.setTimeout;
globalThis.setTimeout=(...args)=>{const t=nativeTimeout(...args);t.unref?.();return t};
const callback='#type=recovery&access_token=aaa.bbb.ccc&expires_in=3600&token_type=bearer';
async function load(hash,state){const page=dom(hash,state);await import('./main.js?test='+ ++runs);await new Promise(r=>setImmediate(r));return page;}
test('initial native callback, reload and successful submit keep correct UI and clear history',async()=>{
 const first=await load(callback,null);assert.ok(first.removed());assert.equal(first.elements.email.value,'own@example.invalid');assert.equal(first.button.disabled,false);assert.equal(location.hash,'');
 const resumed=await load('',structuredClone(history.state));assert.ok(resumed.removed());assert.equal(resumed.elements.email.value,'own@example.invalid');assert.equal(resumed.button.disabled,false);
 resumed.elements.password.value=resumed.elements.repeat.value='NewPassword123!';await resumed.form.onsubmit({preventDefault(){}});
 assert.equal(resumed.form.hidden,true);assert.equal(history.state.access,undefined);
 const completed=await load('',structuredClone(history.state));assert.ok(completed.removed());assert.equal(completed.button.disabled,true);assert.ok(completed.message.textContent.includes('истекла'));
});
test('direct numeric recovery stays unchanged, invalid native links cannot fall through',async()=>{
 const numeric=await load('',null);assert.equal(numeric.removed(),false);assert.equal(numeric.button.disabled,false);
 const invalid=await load('#error=access_denied&error_code=otp_expired',null);assert.ok(invalid.removed());assert.equal(invalid.button.disabled,true);
 const reloaded=await load('',structuredClone(history.state));assert.ok(reloaded.removed());assert.equal(reloaded.button.disabled,true);
});
