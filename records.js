import {suggestWebsiteTariff} from './website-intake-contract.js?v=1';
export function recordFacts(r,services,statuses){
 const n=x=>x!==null&&x!==''&&x!==undefined&&Number.isFinite(Number(x))&&Number(x)>0?Number(x):null;
 const fmt=x=>x.toLocaleString('ru-RU',{maximumFractionDigits:4});
 const l=n(r.length_cm),w=n(r.width_cm);
 const site=suggestWebsiteTariff({...r,archived_at:null});
 const material=site?r.material.replace(/ · LAB сайт$/, '').replace(/, (?:тонирование|защитная плёнка)$/, ''):r.material;
 const d=r.created_at?new Date(r.created_at):null;
 return [['Телефон',r.phone||'—'],['Услуга',site?.label??services[r.service]??r.service??'—'],['Материал',material||'Не указан'],['Габариты',l!==null||w!==null?(l===null?'—':fmt(l))+' × '+(w===null?'—':fmt(w))+' см':'Не указаны'],['Площадь',l!==null&&w!==null?fmt(l*w/10000)+' м²':'Нужны оба размера'],['Стоимость','По смете · тарифы LAB не утверждены'],['Статус',statuses[r.status]??r.status??'—'],['Обращение',d&&!Number.isNaN(d.getTime())?d.toLocaleString('ru-RU'):'—']];
}

export async function previewLeadPrice(api,current,lead){
 const s=suggestWebsiteTariff(lead);
 if(!s||s.quantity===null||!current?.catalogue?.services?.some(x=>x.id===s.tariff&&x.unit===s.unit))return null;
 const costs=Object.fromEntries(['materialPerUnit','laborHoursPerUnit','laborRate','consumablesPerUnit','otherDirectPerUnit','transport','crewPayout'].map(k=>[k,null]));
 const result=await api.quote({serviceId:s.tariff,quantity:s.quantity,complexity:1,urgency:1,costs},current.version);
 const amount=result?.customer?.gross;
 if(typeof amount!=='number'||!Number.isFinite(amount)||amount<0)return null;
 return {amount,version:current.version,tariff:s.tariff,requiresConfirmation:true,quoteBlocked:result.quoteBlocked===true};
}
