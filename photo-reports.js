const LIMIT=2*1024*1024;
export function photoPath(path){
 const u='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
 if(typeof path!=='string'||!new RegExp('^'+u+'/'+u+'/'+u+'\\.jpg$','i').test(path))throw Error('Неверный путь фотоотчёта');
 return path;
}
export async function prepareJpeg(file){
 if(!file||!file.type.startsWith('image/')||file.size>30*1024*1024)throw Error('Выберите изображение до 30 МБ.');
 const url=URL.createObjectURL(file),img=new Image();
 try{await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('Не удалось открыть фото. Попробуйте JPEG или PNG.'));img.src=url});
  if(!img.naturalWidth||!img.naturalHeight)throw Error('Пустое изображение');
  const scale=Math.min(1,1600/Math.max(img.naturalWidth,img.naturalHeight)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('Не удалось подготовить фото');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
  for(const quality of [.8,.65,.5,.35]){const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));if(blob?.type==='image/jpeg'&&blob.size>0&&blob.size<=LIMIT)return blob}
  throw Error('Фото слишком большое. Выберите другое.');
 }finally{URL.revokeObjectURL(url)}
}
export async function uploadReport({rpc,storage,scope,caption,id,blob}){
 const ticket=await rpc('reserve',{...scope,id,caption,confirm:true});const path=photoPath(ticket.path);
 if(ticket.state==='READY')return ticket;
 let commit=await rpc('commit',{id});if(commit.state==='READY')return commit;
 let uploadError=null;try{await storage(path,'POST',blob)}catch(e){uploadError=e}
 commit=await rpc('commit',{id});if(commit.state!=='READY')throw uploadError??Error('Фото не сохранено. Повторите.');
 return commit;
}
const E=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n};
const B=(title,fn)=>{const b=E('button',title);b.type='button';b.onclick=fn;return b};
const L=(title,n)=>{const l=E('label',title);l.append(n);return l};
export function photoPanel({crm,scope,canUpload=false}){
 const root=E('details',null,'photo-report'),summary=E('summary','Фотоотчёт'),status=E('p',null,'photo-status'),list=E('div',null,'photo-list');
 root.append(summary,status,list);status.setAttribute('role','status');status.setAttribute('aria-live','polite');
 const rpc=(action,p={})=>crm.request('/rest/v1/rpc/crm_team_photo_flow','POST',{action,p});
 const storage=(path,method,body)=>crm.photoBlob(photoPath(path),method,body);
 let loading=false,loaded=false,busy=false,pending=null;
 const say=text=>{status.textContent=text;};
 async function show(item,card,button){
  button.disabled=true;
  try{const bytes=await storage(item.path,'GET');if(!root.isConnected)return;
   const sig=new Uint8Array(await bytes.slice(0,3).arrayBuffer());if(sig[0]!==255||sig[1]!==216||sig[2]!==255)throw Error('Файл не похож на JPEG.');
   const url=URL.createObjectURL(new Blob([bytes],{type:'image/jpeg'})),img=E('img',null,'photo-preview');img.alt='Фотоотчёт '+(item.caption??'');
   img.onload=img.onerror=()=>URL.revokeObjectURL(url);img.src=url;card.append(img);button.remove();
  }catch(e){say(e.message||'Не удалось открыть фотографию.');button.disabled=false}
 }
 async function refresh(){
  if(loading)return;loading=true;say('Загружаем список фотографий…');
  try{const rows=await rpc('list',scope);if(!Array.isArray(rows))throw Error('Неверный список фотоотчёта');
   if(!root.isConnected)return;list.replaceChildren();if(!rows.length)list.append(E('p','Фотоотчётов пока нет.','photo-status'));
   for(const item of rows){const card=E('div',null,'photo-card');card.append(E('p',(item.by??'Исполнитель')+' · '+new Date(item.created_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})),E('p',item.task_label?'Задача: '+item.task_label:''),E('p',item.caption??''));
    const open=B('Посмотреть фото',()=>show(item,card,open));card.append(open);list.append(card)}
   loaded=true;say('');
  }catch(e){say(e.message||'Не удалось загрузить список фото.');loaded=false}finally{loading=false}
 }
 root.addEventListener('toggle',()=>{if(root.open&&!loaded)refresh()});
 root.append(B('Обновить фотоотчёт',refresh));
 if(canUpload){
  const camera=E('input'),gallery=E('input'),note=E('textarea'),ack=E('input');camera.type=gallery.type='file';camera.accept=gallery.accept='image/*';camera.setAttribute('capture','environment');note.maxLength=300;ack.type='checkbox';
  const form=E('section',null,'photo-form');let file=null;
  const upload=B('Загрузить фото',async()=>{
   if(busy)return;if(!file||!ack.checked){say('Выберите фото и подтвердите, что это тестовое изображение.');return}
   busy=true;upload.disabled=camera.disabled=gallery.disabled=note.disabled=ack.disabled=true;say('Подготавливаем фотографию…');
   try{if(!pending)pending={id:crypto.randomUUID(),caption:note.value.trim(),blob:await prepareJpeg(file)};
    say('Загружаем защищённый фотоотчёт… не закрывайте экран.');
    await uploadReport({rpc,storage,scope,caption:pending.caption,id:pending.id,blob:pending.blob});
    pending=null;file=null;camera.value=gallery.value='';note.value='';ack.checked=false;
    await refresh();say('Фотография сохранена в заказе.');
   }catch(e){say((e.message||'Фото не сохранилось.')+' Если загрузка прервалась, повторите с тем же файлом.')}finally{busy=false;upload.disabled=camera.disabled=gallery.disabled=note.disabled=ack.disabled=false}
  });
  camera.onchange=()=>{file=camera.files?.[0]??null;gallery.value='';pending=null;say(file?'Выбрано фото с камеры.':'')};
  gallery.onchange=()=>{file=gallery.files?.[0]??null;camera.value='';pending=null;say(file?'Выбрано изображение.':'')};
  note.oninput=()=>{if(pending){say('Для повторной загрузки сохраните исходную подпись.');note.value=pending.caption}};
  form.append(E('p','Только тестовые фотографии без людей, документов и личных данных.','photo-status'),L('Сфотографировать',camera),L('Выбрать из галереи',gallery),L('Короткое пояснение',note),L('Подтверждаю тестовое фото без персональных данных',ack),upload);root.append(form);
 }
 return root;
}
