(() => {
 const button=document.getElementById('installTeam'),help=document.getElementById('installTeamHelp');
 let pending=null;
 const standalone=()=>window.matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
 const apple=()=>/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 const hide=()=>{if(standalone()){button.hidden=true;help.hidden=true}};
 window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();pending=e;if(!standalone())button.hidden=false});
 window.addEventListener('appinstalled',()=>{pending=null;button.hidden=true;help.textContent='Кабинет исполнителя установлен.';help.hidden=false});
 const fallback=()=>apple()?'На iPhone/iPad откройте эту страницу в Safari: «Поделиться» → «На экран Домой».':'В меню браузера выберите «Установить приложение» или «Добавить на главный экран».';
 button.addEventListener('click',async()=>{
   if(standalone()){hide();return}
   if(pending){
     const prompt=pending;pending=null;
     try{await prompt.prompt();const choice=await prompt.userChoice;help.textContent=choice.outcome==='accepted'?'Установка подтверждена.':fallback()}
     catch{help.textContent=fallback()}
   }else help.textContent=fallback();
   help.hidden=false;
 });
 hide();
 if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js',{scope:'./'}).catch(()=>{});
})();
