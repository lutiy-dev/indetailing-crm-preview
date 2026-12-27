import test from 'node:test';import assert from 'node:assert/strict';
import {deadlineModel,loadOverview} from './overview.js';
const mk=(id,due_on,state='ASSIGNED',priority=1)=>({id,due_on,state,priority,summary:'LAB заказ '+id,contact:{phone:'private'},gross:1000});
test('deadline priority: overdue, today, soon, later, no date; terminal orders excluded',()=>{
 const rows=[mk('far','2027-01-10','ASSIGNED',3),mk('today','2026-12-28'),mk('late','2026-12-26'),mk('done','2026-12-25','COMPLETE'),mk('soon','2026-12-29'),mk('bad','2026-02-30'),mk('cancelled','2026-12-25','CANCELLED')];
 const m=deadlineModel(rows,'2026-12-28');assert.deepEqual(m.map(x=>x.id),['late','today','soon','far','bad']);assert.deepEqual(m.map(x=>x.tone),['overdue','today','soon','later','unknown']);assert.ok(m.every(x=>!('contact' in x)&&!('gross' in x)));
});
test('overview uses protected reads only, explicit session required, does not show estimated gross as payment',async()=>{
 let calls=[];const crm={request:async(path,method,body)=>{calls.push([path,method,body]);if(body?.action==='session')return {role:'admin',lab:true};if(body?.action==='order.list')return [mk('late','2026-12-26')];if(path.includes('analytics'))return {kind:'working_lab',counts:{total:3,active:2,archived:1},preliminary_quotes:{active_requests_with_snapshot:1,gross:3000}};if(path.includes('crm_activity'))return [{action:'LEAD_CREATED',occurred_at:'2026-12-27T11:00:00Z',request_id:'abc'}];throw Error('unexpected')}};
 const a=await loadOverview(crm,()=>true,'2026-12-28');assert.equal(a.active,2);assert.equal(a.quoted,1);assert.equal(a.orders[0].tone,'overdue');assert.equal(a.events.length,1);assert.equal('paid' in a,false);assert.equal(calls.length,4);assert.ok(calls.every(c=>c[1]==='GET'||['session','order.list'].includes(c[2]?.action)||c[0].includes('analytics')));
 calls=[];crm.request=async(...args)=>{calls.push(args);return {role:'brigadier',lab:true}};await assert.rejects(loadOverview(crm,()=>true,'2026-12-28'),/DENIED/);assert.equal(calls.length,1);
});
test('closed view cancels before data access, and pagination detects duplicate order IDs',async()=>{
 let calls=0;const crm={request:async(path,method,body)=>{calls++;if(body?.action==='session')return {role:'admin',lab:true};return Array.from({length:100},(_,i)=>mk(String(i),'2026-12-28'))}};
 await assert.rejects(loadOverview(crm,()=>false,'2026-12-28'),/CLOSED/);assert.equal(calls,0);
});
test('closed view after session stops reads, repeated page fails safely',async()=>{
 let open=true,calls=0;
 const crm={request:async(path,method,body)=>{calls++;if(body?.action==='session'){open=false;return {role:'admin',lab:true}}}};
 await assert.rejects(loadOverview(crm,()=>open,'2026-12-28'),/CLOSED/);assert.equal(calls,1);
 const repeated=Array.from({length:100},(_,i)=>mk(String(i),'2026-12-28'));
 crm.request=async(path,method,body)=>body?.action==='session'?{role:'admin',lab:true}:body?.action==='order.list'?repeated:path.includes('analytics')?{kind:'working_lab',counts:{active:0},preliminary_quotes:{active_requests_with_snapshot:0}}:[];
 await assert.rejects(loadOverview(crm,()=>true,'2026-12-28'),/INVALID_ORDER_PAGE/);
});
