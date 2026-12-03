const $=id=>document.getElementById(id),money=c=>'R'+(c/100).toFixed(2).replace(/\.00$/,'');
const h=(t,a,...c)=>{const e=document.createElement(t);for(const k in a||{})k.startsWith('on')?e.addEventListener(k.slice(2),a[k]):k==='class'?e.className=a[k]:k in e?e[k]=a[k]:e.setAttribute(k,a[k]);e.append(...c.flat().filter(x=>x!=null));return e;};
async function api(p,o={}){const r=await fetch(p,{method:o.method,headers:{'Content-Type':'application/json',...(o.headers||{})},body:o.body&&JSON.stringify(o.body)});
  const j=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(j.error||'Request failed'),{status:r.status});return j;}
function live(fn){fn();try{new EventSource('/api/stream').onmessage=fn;}catch(e){}setInterval(fn,10000);}
