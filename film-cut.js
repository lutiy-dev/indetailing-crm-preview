/** Deterministic rectangular strip packing. All geometry is integer mm.
 * Heuristic, not guaranteed optimal. Guillotine split; no stock side effects.
 */
const int=(v,min,max,title)=>{if(!Number.isSafeInteger(v)||v<min||v>max)throw Error(title);return v};
const money=v=>Math.round((v+Number.EPSILON)*100)/100;
export function planFilmCut({width,length,pricePerM2,margin=0,minOffcut=100,parts}){
 width=int(width,1,10000,'Ширина рулона: 1–10000 мм');length=int(length,1,100000,'Длина рулона: 1–100000 мм');
 margin=int(margin,0,500,'Припуск: 0–500 мм на сторону');minOffcut=int(minOffcut,1,10000,'Минимальный размер остатка: 1–10000 мм');
 if(typeof pricePerM2!=='number'||!Number.isFinite(pricePerM2)||pricePerM2<0||pricePerM2>1e6)throw Error('Введите цену материала за м²');
 if(!Array.isArray(parts)||!parts.length||parts.length>50)throw Error('Добавьте от 1 до 50 типов деталей');
 const items=[];parts.forEach((p,i)=>{
  const w=int(p.w,1,100000,'Ширина детали должна быть положительным целым числом'),h=int(p.h,1,100000,'Длина детали должна быть положительным целым числом'),count=int(p.count,1,200,'Количество: 1–200');
  if(items.length+count>200)throw Error('Не более 200 деталей в одном раскрое');
  for(let n=0;n<count;n++)items.push({id:i+1,index:n+1,w:w+2*margin,h:h+2*margin,net:w*h,rotate:p.rotate===true});
 });
 const pack=(sorted,split)=>{
  let free=[{x:0,y:0,w:width,h:length}],placed=[];
  for(const item of sorted){
   let best=null;
   for(let f of free)for(const [w,h,rotated] of [[item.w,item.h,false],...(item.rotate&&item.w!==item.h?[[item.h,item.w,true]]:[])]){
    if(w>f.w||h>f.h)continue;
    const score=[f.y+h,f.y,f.x,Math.min(f.w-w,f.h-h),rotated?1:0];
    if(!best||score.some((v,i)=>score.slice(0,i).every((x,j)=>x===best.score[j])&&v<best.score[i]))best={f,w,h,rotated,score};
   }
   if(!best)return null;
   const {f,w,h,rotated}=best;free=free.filter(x=>x!==f);placed.push({id:item.id,index:item.index,x:f.x,y:f.y,w,h,net:item.net,rotated});
   const pieces=split===0?[{x:f.x+w,y:f.y,w:f.w-w,h},{x:f.x,y:f.y+h,w:f.w,h:f.h-h}]:[{x:f.x+w,y:f.y,w:f.w-w,h:f.h},{x:f.x,y:f.y+h,w,h:f.h-h}];
   free.push(...pieces.filter(x=>x.w>0&&x.h>0));
  }
  const used=Math.max(...placed.map(p=>p.y+p.h)),offcuts=free.map(f=>({...f,h:Math.min(f.h,used-f.y)})).filter(f=>f.h>0).map(f=>({...f,reusable:f.w>=minOffcut&&f.h>=minOffcut}));
  return {used,placed,offcuts};
 };
 const sorts=[(a,b)=>Math.max(b.w,b.h)-Math.max(a.w,a.h),(a,b)=>b.w*b.h-a.w*a.h,(a,b)=>b.h-a.h,(a,b)=>b.w-a.w];
 let candidates=[];for(const sort of sorts)for(const split of [0,1]){const r=pack([...items].sort(sort),split);if(r)candidates.push(r);}
 if(!candidates.length)throw Error('Детали не помещаются на один рулон. Проверьте ширину, длину и поворот либо разделите заказ.');
 candidates.sort((a,b)=>a.used-b.used||b.offcuts.filter(x=>x.reusable).reduce((s,x)=>s+x.w*x.h,0)-a.offcuts.filter(x=>x.reusable).reduce((s,x)=>s+x.w*x.h,0));
 const r=candidates[0],area=width*r.used,net=r.placed.reduce((s,p)=>s+p.net,0),cut=r.placed.reduce((s,p)=>s+p.w*p.h,0),reusable=r.offcuts.filter(x=>x.reusable).reduce((s,p)=>s+p.w*p.h,0),scrap=area-net-reusable;
 if(scrap<0||r.offcuts.reduce((s,p)=>s+p.w*p.h,0)!==area-cut)throw Error('Не сошёлся баланс площадей');
 return {...r,width,length,remainingLength:length-r.used,areaM2:area/1e6,netM2:net/1e6,cutM2:cut/1e6,allowanceM2:(cut-net)/1e6,reusableM2:reusable/1e6,scrapM2:scrap/1e6,smallOffcutsM2:(area-cut-reusable)/1e6,remainingM2:(length-r.used)*width/1e6,materialCost:money(area/1e6*pricePerM2),pricePerM2,margin,minOffcut};
}
export function filmEstimate(plan,reserve){
 if(!Number.isFinite(reserve)||reserve<0||reserve>1)throw Error('Некорректный резерв');
 const perUnit=plan.materialCost/plan.netM2;
 if(!Number.isFinite(perUnit)||perUnit>1e9)throw Error('Себестоимость выходит за пределы сметы');
 const total=money(plan.netM2*perUnit*(1+reserve));
 return {quantity:plan.netM2,materialPerUnit:perUnit,waste:reserve,expectedMaterial:total,reserveCost:money(total-plan.materialCost)};
}
