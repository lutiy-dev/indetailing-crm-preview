// Narrow authenticated snapshot-to-order LAB API.
const id=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const labDistricts=Object.freeze(['LAB Центр','LAB Север','LAB Юг','LAB Восток','LAB Запад']);
export function canonicalBridgeLead(l){return !!l&&!l.archived_at&&id.test(l.request_id??'')&&/^LAB (клиент|тест|вымышленный клиент)( [0-9]{1,3})?$/.test(l.client_name??'')&&/^\+10000000[0-9]{3}$/.test(l.phone??'')&&(l.source===undefined||l.source==='LAB')}
export function snapshotPreparePayload(snapshotId,district,due,confirm){
 if(confirm!==true||!id.test(snapshotId??'')||!labDistricts.includes(district)||!/^\d{4}-\d{2}-\d{2}$/.test(due??''))throw Error('Выберите район, дату и подтвердите создание учебного заказа.');
 return {snapshot_id:snapshotId,district,due_on:due,confirm:true};
}
export function snapshotPublishPayload(orderId,confirm){
 if(confirm!==true||!id.test(orderId??''))throw Error('Отметьте подтверждение публикации учебного заказа.');
 return {order_id:orderId,confirm:true};
}
export function createSnapshotOrderApi(crm){
 if(typeof crm?.request!=='function')throw Error('CRM_REQUIRED');
 const invoke=async(action,p)=>{try{return await crm.request('/rest/v1/rpc/crm_v05_snapshot_action','POST',{p_action:action,p})}catch(e){if(e.status===400)throw Error('Сервер отклонил связку: проверьте актуальность сметы, существующий заказ, дату и бюджет. Тарифы и прежние заказы не изменены.');throw e}};
 return Object.freeze({prepare:(s,d,t,c)=>invoke('prepare',snapshotPreparePayload(s,d,t,c)),publish:(o,c)=>invoke('publish',snapshotPublishPayload(o,c))});
}
