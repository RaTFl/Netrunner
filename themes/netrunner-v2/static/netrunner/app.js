const nav=document.querySelector('#nav-links'),toggle=document.querySelector('#menu-toggle');
if(toggle&&nav){toggle.addEventListener('click',()=>{const open=nav.classList.toggle('open');toggle.setAttribute('aria-expanded',String(open));toggle.setAttribute('aria-label',open?'Cerrar menú':'Abrir menú');});nav.querySelectorAll('a').forEach(a=>a.addEventListener('click',()=>{nav.classList.remove('open');toggle.setAttribute('aria-expanded','false');}));}
const filters=[...document.querySelectorAll('.filter')],input=document.querySelector('#search'),rows=[...document.querySelectorAll('#articles [data-category]')],count=document.querySelector('#count'),empty=document.querySelector('#empty');let category='Todos';
const normalize=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
function apply(){
  const industrial=document.getElementById('nr-industrial');
  if(industrial) industrial.hidden=category!=='OT/ICS';
  let n=0;for(const row of rows){const show=(category==='Todos'||row.dataset.category===category)&&normalize(row.dataset.search+' '+row.textContent).includes(normalize(input?.value.trim()||''));row.hidden=!show;if(show)n++;}if(count)count.textContent=n+' de '+rows.length+' publicaciones';if(empty)empty.hidden=n!==0;filters.forEach(b=>{const active=b.dataset.filter===category;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});}
filters.forEach(b=>b.addEventListener('click',()=>{category=b.dataset.filter;apply();}));input?.addEventListener('input',apply);document.querySelectorAll('[data-area]').forEach(a=>a.addEventListener('click',()=>{category=a.dataset.area;if(input)input.value='';apply();}));apply();
document.querySelectorAll('.prose pre').forEach(pre=>{const btn=document.createElement('button');btn.className='copy-code';btn.textContent='Copiar código';btn.addEventListener('click',async()=>{try{await navigator.clipboard.writeText((pre.querySelector('code')||pre).innerText);btn.textContent='Copiado';setTimeout(()=>btn.textContent='Copiar código',1400);}catch{btn.textContent='No se pudo copiar';}});pre.before(btn);});
document.querySelectorAll('.prose img').forEach(img=>{if(img.closest('a'))return;img.tabIndex=0;img.setAttribute('role','button');img.setAttribute('aria-label','Ampliar imagen: '+(img.alt||'evidencia'));function open(){const d=document.createElement('dialog');d.className='image-modal';const close=document.createElement('button');close.className='close';close.textContent='×';close.setAttribute('aria-label','Cerrar imagen');const copy=document.createElement('img');copy.src=img.currentSrc||img.src;copy.alt=img.alt;d.append(close,copy);document.body.append(d);close.onclick=()=>d.close();d.addEventListener('close',()=>{d.remove();img.focus();});d.showModal();close.focus();}img.addEventListener('click',open);img.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}});});

// Mantener los enlaces anteriores a la sección industrial.
function nrLegacyIndustrialLink(){
  if(location.hash==='#ot' && document.getElementById('nr-industrial')){
    category='OT/ICS';
    if(input) input.value='';
    apply();
    history.replaceState(null,'','#blog');
    document.getElementById('blog').scrollIntoView();
  }
}
window.addEventListener('hashchange',nrLegacyIndustrialLink);
nrLegacyIndustrialLink();
