import test from 'node:test';import assert from 'node:assert/strict';import {importLegacyGallery} from './gallery.js';
test('legacy import requires all explicit acknowledgments and sends no image or spoofed actor',async()=>{
 const calls=[];const crm={request:async(...a)=>{calls.push(a);return {imported:2,replayed:false}}};
 await assert.rejects(importLegacyGallery(crm,{rights:true,nonidentifying:false,confirm:true}),/EXPLICIT_REVIEW_REQUIRED/);assert.equal(calls.length,0);
 const result=await importLegacyGallery(crm,{rights:true,nonidentifying:true,confirm:true});assert.equal(result.imported,2);assert.deepEqual(calls,[['/rest/v1/rpc/crm_gallery_import_legacy','POST',{p_rights:true,p_nonidentifying:true,p_confirm:true}]]);
});
test('replay cannot reapprove photos and unexpected response fails visibly',async()=>{
 const flags={rights:true,nonidentifying:true,confirm:true};assert.equal((await importLegacyGallery({request:async()=>({imported:0,replayed:true})},flags)).replayed,true);
 await assert.rejects(importLegacyGallery({request:async()=>({imported:1})},flags),/INVALID_IMPORT_ACK/);
});
