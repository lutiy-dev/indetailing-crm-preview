(function(){
 const root=document.documentElement,key='indetailing.crm.theme.v1';
 let saved;try{saved=localStorage.getItem(key)}catch{}
 const preferred=saved==='light'||saved==='dark'?saved:(globalThis.matchMedia?.('(prefers-color-scheme: light)')?.matches?'light':'dark');
 function set(theme){root.dataset.theme=theme;const meta=document.querySelector('meta[name=theme-color]');if(meta)meta.content=theme==='dark'?'#191c19':'#4b352a';const button=document.getElementById('themeToggle');if(button){const path=theme==='dark'?'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1':'M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12Z';button.innerHTML='<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="'+path+'"/></svg>';button.setAttribute('aria-label',theme==='dark'?'Включить светлую тему':'Включить тёмную тему');button.setAttribute('aria-pressed',String(theme==='dark'))}}
 set(preferred);
 document.addEventListener('DOMContentLoaded',()=>{set(root.dataset.theme);document.getElementById('themeToggle').onclick=()=>{const theme=root.dataset.theme==='dark'?'light':'dark';set(theme);try{localStorage.setItem(key,theme)}catch{}}});
})();
