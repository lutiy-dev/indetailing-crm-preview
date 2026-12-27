import test from 'node:test';
import assert from 'node:assert/strict';
import * as card from './records.js';
import {makeWebsiteLead} from './website-intake-contract.js';
const lead=makeWebsiteLead({v:1,id:'a1234567-1234-4123-a123-1234567890ab',kind:1,length:300,width:200});
const services={glass:'Стекло'},statuses={NEW:'Новая'};
test('exact service and material each shown once; dimensions retained',()=>{
 const facts=Object.fromEntries(card.recordFacts({...lead,status:'NEW'},services,statuses));
 assert.equal(facts.Услуга,'Тонирование окон');
 assert.equal(facts.Материал,'Оконное стекло');
 assert.equal(facts.Площадь,'6 м²');
});
test('manual glass lead never falsely relabelled',()=>{
 const facts=Object.fromEntries(card.recordFacts({...lead,client_name:'Другой',status:'NEW'},services,statuses));
 assert.equal(facts.Услуга,'Стекло');
});
test('preliminary reads approved server calculator, no invented quote',async()=>{
 const api={quote:async(input,version)=>{
  assert.equal(input.serviceId,'WN-01');assert.equal(input.quantity,6);assert.equal(version,1);
  assert.ok(Object.values(input.costs).every(v=>v===null));
  return {customer:{gross:9000},quoteBlocked:true};
 }};
 const v=await card.previewLeadPrice(api,{version:1,catalogue:{services:[{id:'WN-01',unit:'м²'}]}},lead);
 assert.equal(v.amount,9000);assert.equal(v.requiresConfirmation,true);
});
test('no tariff or missing quantity never becomes numeric price',async()=>{
 const api={quote:()=>{throw Error('must not calculate')}};
 assert.equal(await card.previewLeadPrice(api,{version:1,catalogue:{services:[]}},lead),null);
 assert.equal(await card.previewLeadPrice(api,{version:1,catalogue:{services:[{id:'WN-01',unit:'м²'}]}},{...lead,length_cm:null}),null);
});
