import {renderLeadCards} from './lead-card-ui.js?v=1';
import {makeWebsiteLead} from './website-intake-contract.js?v=1';
import {enhanceSelect} from './picker.js?v=7';
const services={glass:'Стекло',countertop:'Столешницы',furniture:'Мебель',cleaning:'Клининг',partner:'Партнёрство'},statuses={NEW:'Новая',CONTACTED:'Связались',QUOTE:'Смета',APPROVED:'Согласована',IN_PROGRESS:'В работе',COMPLETE:'Завершена',LOST:'Отказ'};
const rows=[
 {...makeWebsiteLead({v:1,id:'a1234567-1234-4123-a123-1234567890ab',kind:1,length:300,width:200}),status:'NEW',created_at:'2026-01-01T10:00:00Z',updated_at:'2026-01-01T10:00:00Z'},
 {...makeWebsiteLead({v:1,id:'b1234567-1234-4123-a123-1234567890ab',kind:0,length:null,width:null}),status:'CONTACTED',created_at:'2026-01-01T10:00:00Z',updated_at:'2026-01-01T10:00:00Z'},
 {...makeWebsiteLead({v:1,id:'c1234567-1234-4123-a123-1234567890ab',kind:2,length:200,width:120}),status:'COMPLETE',created_at:'2026-01-01T10:00:00Z',updated_at:'2026-01-01T10:00:00Z',quote_summary:{gross:9876,version:1,stale:false}}
];
const p=document.querySelector('#message'),say=msg=>{p.textContent=msg;};
const el=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n};
renderLeadCards({root:document.querySelector('#leads'),visible:rows,active:()=>true,services,statuses,crm:{request:()=>Promise.reject(Error('Вымышленный fixture, без сети'))},enhanceSelect,
 onSaved:()=>say('Fixture'),onError:e=>say(e.message),onQuote:r=>say('ДЕМО: открыть смету для '+r.client_name),onUpdate:(b,r,status,note)=>say('ДЕМО: '+status+' · '+note),
 api:{current:async()=>({version:1,catalogue:{services:[{id:'WN-01',unit:'м²'}]}}),quote:async()=>({customer:{gross:12345},quoteBlocked:true})},
 photoPanel:()=>{const s=el('section');s.append(el('h3','Демо-фото'),el('p','Вымышленное фото для проверки ширины поля'));const input=el('input');input.type='file';input.multiple=true;s.append(input);return s}
});
