// Graba el video demo de Rutavia (ruteador + app del chofer + seguimiento del cliente) y deja la línea de tiempo para la narración.
// La nube (Supabase) se simula acá mismo, en memoria: el video usa la demo con datos de ejemplo y no toca la base real.
const {chromium}=require('playwright');const fs=require('fs');const path=require('path');const {execSync}=require('child_process');
const V=__dirname,ROOT=path.join(V,'..'),OUT=path.join(V,'out');fs.mkdirSync(OUT,{recursive:true});
const N=JSON.parse(fs.readFileSync(path.join(V,'narracion.json'),'utf8'));
const SIN_VOZ=!!process.env.SIN_VOZ;
const dur=id=>{if(SIN_VOZ)return 1200;try{return parseFloat(execSync(`ffprobe -v error -show_entries format=duration -of csv=p=0 "${path.join(OUT,id+'.wav')}"`).toString())*1000}catch(e){return 3000}};
const W=1280,H=720,timeline=[];

/* ---------- Nube simulada (mismas funciones que supabase/chofer.sql) ---------- */
const NUBE={viajes:[],ev:[],adj:{},pos:null,nid:0};
const ahoraISO=()=>new Date().toISOString();
const buscar=t=>NUBE.viajes.find(v=>v.token===t||v.corto===t);
function posEnRuta(v){ // el vehículo entre la última parada hecha y la próxima
  const st=v.datos.stops,hechas=new Set(NUBE.ev.filter(e=>e.viaje===v.datos.id&&['Entregado','No entregado','Reprogramado'].includes(e.estado)).map(e=>e.parada));
  const i=st.findIndex((s,k)=>!hechas.has(k));const a=i>0?st[i-1]:(v.datos.depo&&v.datos.depo.lat!=null?v.datos.depo:st[0]),b=st[i<0?st.length-1:i];
  return {lat:a.lat+(b.lat-a.lat)*0.55,lng:a.lng+(b.lng-a.lng)*0.55};
}
const RPC={
  publicar_viaje:({p_viaje_id,p_datos})=>{let v=NUBE.viajes.find(x=>x.datos.id===p_viaje_id);
    if(!v){v={token:'tok'+Math.random().toString(36).slice(2),corto:'Rv7Kq2Xa',seg:{}};NUBE.viajes.push(v)}
    v.datos=p_datos;p_datos.stops.forEach((s,i)=>{if(!v.seg[s.pedId])v.seg[s.pedId]='S'+i+'x'+Math.random().toString(36).slice(2,8)});
    return {token:v.token,corto:v.corto,seg:v.seg}},
  viaje_chofer:({p_token})=>{const v=buscar(p_token);if(!v)throw {code:'P0010',message:'link inválido'};
    const evs=NUBE.ev.filter(e=>e.viaje===v.datos.id),ult={};for(const e of evs)if(['Iniciado','Entregado','No entregado','Reprogramado'].includes(e.estado))ult[e.parada==null?'ini':e.parada]=e;
    return {empresa:'Distribuidora del Sur',viaje:v.datos,expira:new Date(Date.now()+6*864e5).toISOString(),seg:v.seg,finalizado:null,
      novedades:evs.filter(e=>e.estado==='Novedad').map(e=>({parada:e.parada,motivo:e.motivo,obs:e.obs,hora:e.hora})),
      estados:Object.values(ult).map(e=>({parada:e.parada,estado:e.estado,motivo:e.motivo,recibio:e.recibio,obs:e.obs,hora:e.hora,foto:!!e.foto,firma:!!e.firma}))}},
  registrar_entrega:a=>{const v=buscar(a.p_token);if(!v)throw {code:'P0010',message:'link inválido'};
    const dup=NUBE.ev.find(e=>e.clave===a.p_clave);if(dup)return dup.id;
    const id=++NUBE.nid;const st=a.p_parada!=null?v.datos.stops[a.p_parada]:null;
    NUBE.ev.push({id,clave:a.p_clave,viaje:v.datos.id,parada:a.p_parada,ped:st?st.pedId:null,estado:a.p_estado,motivo:a.p_motivo,recibio:a.p_recibio,obs:a.p_obs,
      foto:!!a.p_foto,firma:!!a.p_firma,lat:a.p_lat,lng:a.p_lng,prec:a.p_precision,hora:a.p_hora||ahoraISO()});
    NUBE.adj[id]={foto:a.p_foto||null,firma:a.p_firma||null};NUBE.pos=ahoraISO();return id},
  registrar_posicion:()=>{NUBE.pos=ahoraISO();return true},
  seguimiento:({p_codigo})=>{for(const v of NUBE.viajes)for(const [ped,c] of Object.entries(v.seg))if(c===p_codigo){
      const i=v.datos.stops.findIndex(s=>s.pedId===ped),s=v.datos.stops[i],evs=NUBE.ev.filter(e=>e.viaje===v.datos.id);
      const fin=evs.filter(e=>e.parada===i&&['Entregado','No entregado','Reprogramado'].includes(e.estado)).pop(),ini=evs.find(e=>e.estado==='Iniciado');
      const antes=v.datos.stops.slice(0,i).filter((x,k)=>!evs.some(e=>e.parada===k&&['Entregado','No entregado','Reprogramado'].includes(e.estado))).length;
      const prog=new Date(v.datos.fecha+'T00:00:00-03:00');prog.setMinutes(Math.round(s.arr||0));
      return {empresa:'Distribuidora del Sur',cliente:s.cli,dir:s.dir,lat:s.lat,lng:s.lng,pedido:ped,fecha:v.datos.fecha,desde:s.desde,hasta:s.hasta,programada:prog.toISOString(),
        iniciado:ini?ini.hora:null,finalizado:null,estado:fin?fin.estado:ini?'En camino':'Programado',hora:fin?fin.hora:null,motivo:fin?fin.motivo:null,recibio:fin?fin.recibio:null,
        antes,eta:ini&&!fin?new Date(Date.now()+(18+antes*22)*60000).toISOString():null,camion:ini&&!fin?Object.assign(posEnRuta(v),{hora:NUBE.pos||ahoraISO()}):null}}
    throw {code:'P0010',message:'link inválido'}},
  entregas_empresa:({p_desde_id})=>NUBE.ev.filter(e=>e.id>(p_desde_id||0)).map(e=>({id:e.id,viaje:e.viaje,parada:e.parada,ped:e.ped,estado:e.estado,motivo:e.motivo,recibio:e.recibio,obs:e.obs,lat:e.lat,lng:e.lng,prec:e.prec,hora:e.hora,foto:e.foto,firma:e.firma})),
  posiciones_empresa:()=>NUBE.viajes.filter(v=>NUBE.ev.some(e=>e.viaje===v.datos.id&&e.estado==='Iniciado')).map(v=>Object.assign({viaje:v.datos.id,prec:12,hora:NUBE.pos||ahoraISO()},posEnRuta(v))),
  recorrido_viaje:()=>[],
  entrega_adjuntos:({p_id})=>NUBE.adj[p_id]||{foto:null,firma:null}
};
const CORS={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};

// Servidor local: la app del chofer necesita http (con file:// la carpeta no abre su index.html)
const http=require('http');const TIPOS={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.json':'application/json','.webmanifest':'application/manifest+json','.csv':'text/csv'};
const srv=http.createServer((q,r)=>{let f=decodeURIComponent(q.url.split('?')[0]);if(f.endsWith('/'))f+='index.html';const fp=path.join(ROOT,path.normalize(f));
  if(!fp.startsWith(ROOT)||!fs.existsSync(fp)||fs.statSync(fp).isDirectory()){r.writeHead(404);return r.end()}
  r.writeHead(200,{'content-type':TIPOS[path.extname(fp)]||'application/octet-stream'});fs.createReadStream(fp).pipe(r)});
(async()=>{
await new Promise(ok=>srv.listen(0,'127.0.0.1',ok));const BASE='http://127.0.0.1:'+srv.address().port;
const b=await chromium.launch();
const ctx=await b.newContext({viewport:{width:W,height:H},deviceScaleFactor:process.env.SHOTS?2:1,recordVideo:{dir:path.join(OUT,'raw'),size:{width:W,height:H}},colorScheme:'light',acceptDownloads:true,locale:'es-AR',timezoneId:'America/Argentina/Buenos_Aires'});
await ctx.route(/supabase\.co\//,async r=>{
  const req=r.request();if(req.method()==='OPTIONS')return r.fulfill({status:204,headers:CORS});
  const u=req.url();const m=u.match(/\/rest\/v1\/rpc\/([a-z_]+)/);
  if(!m)return r.fulfill({status:200,headers:Object.assign({'content-type':'application/json'},CORS),body:'{}'});
  try{const out=(RPC[m[1]]||(()=>({})))(JSON.parse(req.postData()||'{}'));r.fulfill({status:200,headers:Object.assign({'content-type':'application/json'},CORS),body:JSON.stringify(out)})}
  catch(e){r.fulfill({status:400,headers:Object.assign({'content-type':'application/json'},CORS),body:JSON.stringify({code:e.code||'P0001',message:e.message||String(e)})})}
});
// WhatsApp se abre en otra pestaña: en el video no hace falta, se cierra sola
let p=null;ctx.on('page',pg=>{if(p&&pg!==p)pg.close().catch(()=>{})});
await ctx.addInitScript(()=>{
  // Mapas de OpenStreetMap también en la app del chofer (la clave de mapas comerciales solo vale en rutavia.com.ar)
  let cfg;Object.defineProperty(window,'RUTAVIA_CONFIG',{configurable:true,get(){return cfg},set(v){cfg=Object.assign({},v,{geoapifyKey:''})}});
  // GPS del celular simulado
  const pos={coords:{latitude:-34.548,longitude:-58.47,accuracy:12},timestamp:Date.now()};
  try{Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition(ok){setTimeout(()=>ok(pos),150)},watchPosition(ok){setTimeout(()=>ok(pos),300);return 1},clearWatch(){}}})}catch(e){}
  if(window.top!==window)return;
  addEventListener('DOMContentLoaded',()=>{
  const st=document.createElement('style');st.textContent=`
  #cap{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:5000;background:rgba(14,27,46,.94);color:#fff;font:500 19px/1.35 Inter,sans-serif;padding:12px 22px;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.35);width:max-content;max-width:1080px;text-align:center;transition:opacity .3s}
  #cap b{color:#22c7f0;font-family:Montserrat,sans-serif;margin-right:10px;font-weight:800}
  #cur{position:fixed;width:22px;height:22px;border-radius:50%;background:rgba(34,199,240,.35);border:2px solid #0a7fa0;z-index:6000;pointer-events:none;transform:translate(-50%,-50%);left:-50px}
  #cur.dn{transform:translate(-50%,-50%) scale(.7);background:rgba(34,199,240,.75)}
  #cur.an{transition:left .5s ease,top .5s ease}
  #phone{position:fixed;inset:0;z-index:4500;background:linear-gradient(120deg,#0e1b2e,#13253d);display:flex;align-items:center;justify-content:center;gap:70px;opacity:0;transition:opacity .5s;pointer-events:none}
  #phone.on{opacity:1;pointer-events:auto}
  #phone .dev{width:356px;height:610px;border-radius:38px;background:#05090f;padding:12px;box-shadow:0 20px 60px rgba(0,0,0,.5),inset 0 0 0 2px #2a3d57;margin-bottom:60px}
  #phone iframe{width:100%;height:100%;border:0;border-radius:28px;background:#f3f6f9}
  #phone .txt{color:#fff;max-width:430px;font-family:Inter,sans-serif;margin-bottom:60px}
  #phone .txt small{color:#22c7f0;font:800 15px Montserrat,sans-serif;letter-spacing:.12em}
  #phone .txt h2{font:800 40px/1.1 Montserrat,sans-serif;margin:10px 0 14px}
  #phone .txt p{font-size:20px;color:#c4d1df;margin:0;line-height:1.45}
  #end{position:fixed;inset:0;z-index:7000;background:#0e1b2e;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;opacity:0;transition:opacity .6s;font-family:Inter,sans-serif}
  #end.on{opacity:1}#end h1{font:800 64px Montserrat,sans-serif;margin:0;letter-spacing:.02em}#end p{margin:0;font-size:26px;color:#22c7f0;font-weight:600}#end small{font-size:20px;color:#9fb0c4}`;
  document.head.appendChild(st);
  const c=document.createElement('div');c.id='cap';c.style.opacity=0;document.body.appendChild(c);
  const cu=document.createElement('div');cu.id='cur';document.body.appendChild(cu);
  addEventListener('mousemove',e=>{cu.classList.remove('an');cu.style.left=e.clientX+'px';cu.style.top=e.clientY+'px'},true);
  addEventListener('mousedown',()=>cu.classList.add('dn'),true);addEventListener('mouseup',()=>cu.classList.remove('dn'),true);
})});
p=await ctx.newPage();global.P=p;const T0=Date.now();
p.on('pageerror',e=>console.log('PAGEERR',e.message));
await p.goto(BASE+'/index.html?demo');
await p.waitForFunction(()=>/Listo/.test(document.getElementById('status').textContent),null,{timeout:90000}).catch(()=>console.log('no Listo'));
console.log('modo:',await p.textContent('#mode'));
await p.waitForTimeout(1500);
const W8=ms=>p.waitForTimeout(ms);
// Foto de ejemplo de un remito firmado (se arma con HTML, fuera de la grabación)
const fotoPath=path.join(OUT,'remito.jpg');
const remito=async(cli,dir)=>{const c=await b.newContext({viewport:{width:900,height:1200}});const pg=await c.newPage();
  await pg.setContent(`<body style="margin:0;background:#c9b48f;display:flex;align-items:center;justify-content:center;height:1200px;font-family:Arial">
  <div style="background:#fbfaf5;width:700px;height:960px;transform:rotate(-3deg);box-shadow:0 20px 40px rgba(0,0,0,.35);padding:50px;box-sizing:border-box;color:#222">
  <div style="display:flex;justify-content:space-between"><b style="font-size:44px">REMITO</b><span style="font-size:26px">N° 0003-00012874</span></div>
  <p style="font-size:24px;margin:30px 0 6px">Cliente: <b>${cli}</b></p><p style="font-size:22px;margin:0 0 30px">${dir}</p>
  <table style="width:100%;font-size:22px;border-collapse:collapse">${[['Agua mineral 2 L x 6','24'],['Yerba 1 kg','10'],['Galletitas surtidas','18'],['Aceite girasol 1,5 L','12']].map(r=>`<tr><td style="border-bottom:1px solid #999;padding:12px 0">${r[0]}</td><td style="border-bottom:1px solid #999;text-align:right">${r[1]}</td></tr>`).join('')}</table>
  <p style="font-size:22px;margin-top:60px">Recibí conforme:</p><svg width="360" height="120"><path d="M10 80 C60 10 90 110 140 60 S220 20 260 70 S320 90 350 40" stroke="#1d3fa8" stroke-width="5" fill="none"/></svg>
  <p style="font-size:20px;border-top:2px solid #333;width:360px;padding-top:6px">Firma y aclaración</p></div></body>`);
  await pg.screenshot({path:fotoPath,type:'jpeg',quality:80});await c.close()};


// Mueve el cursor a un elemento (de la página o del celular) y lo deja visible
const goto=async loc=>{const l=typeof loc==='string'?p.locator(loc).first():loc;await l.waitFor({timeout:15000});await l.evaluate(e=>{let r=e.getBoundingClientRect();if(r.top<innerHeight*.45||r.bottom>innerHeight*.85){e.scrollIntoView({block:'center'});r=e.getBoundingClientRect();if(r.top<innerHeight*.45)scrollBy(0,r.top-innerHeight*.6)}});await W8(250);const bb=await l.boundingBox();const x=bb.x+bb.width/2,y=bb.y+bb.height/2;
  await p.evaluate(([x,y])=>{const c=document.getElementById('cur');c.classList.add('an');c.style.left=x+'px';c.style.top=y+'px'},[x,y]);
  await p.mouse.move(x,y,{steps:18});await W8(350)};
const click=async loc=>{await goto(loc);await p.evaluate(()=>document.getElementById('cur').classList.add('dn'));await p.mouse.down();await W8(90);await p.mouse.up();await p.evaluate(()=>document.getElementById('cur').classList.remove('dn'))};
// cada paso: muestra el subtítulo, marca el tiempo, hace las acciones y espera a que termine la locución
const step=async(id,fn,extra=600)=>{const s=N.find(x=>x.id===id);const t=Date.now();timeline.push({id,ms:t-T0});
  await p.evaluate(([n,tx])=>{const c=document.getElementById('cap');c.innerHTML=(n?'<b>'+n+'</b>':'')+tx;c.style.opacity=1},[s.n,s.t]);
  if(fn)await fn();if(process.env.SHOTS)await p.screenshot({path:path.join(OUT,'s-'+id+'.png')});const left=dur(id)+extra-(Date.now()-t);if(left>0)await W8(left)};
const phone=async(src,kicker,title,text)=>{await p.evaluate(([src,k,t,x])=>{let o=document.getElementById('phone');
  if(!o){o=document.createElement('div');o.id='phone';o.innerHTML='<div class="dev"><iframe allow="geolocation"></iframe></div><div class="txt"><small></small><h2></h2><p></p></div>';document.body.appendChild(o)}
  const f=o.querySelector('iframe');if(src&&f.getAttribute('src')!==src)f.setAttribute('src',src);o.querySelector('small').textContent=k;o.querySelector('h2').textContent=t;o.querySelector('p').textContent=x;
  requestAnimationFrame(()=>o.classList.add('on'))},[src,kicker,title,text]);await W8(1200)};
const F=()=>p.frameLocator('#phone iframe');
const foto=async n=>{if(!process.env.SHOTS)return;await p.evaluate(()=>document.getElementById('cur').style.visibility='hidden');await p.locator('#phone iframe').screenshot({path:path.join(OUT,'tel-'+n+'.png')});await p.evaluate(()=>document.getElementById('cur').style.visibility='')};

await p.mouse.move(640,400);
await step('intro',null,900);
await step('clientes',async()=>{await click('[data-v=clientes]');await W8(1500);await click('[data-v=vehiculos]')});
await step('importar',async()=>{await click('[data-v=pedidos]');await W8(500);await goto('#v-pedidos .impbar label');await p.mouse.down();await p.mouse.up();await p.setInputFiles('[data-imp=ped]',path.join(V,'ped.csv'))});
await step('armar',async()=>{await click('[data-icancel=ped]');await W8(300);await click('[data-v=plan]');await W8(900);await click('#go');await p.waitForFunction(()=>/Listo/.test(document.getElementById('status').textContent),null,{timeout:60000}).catch(()=>{});
  await p.locator('.side').evaluate(e=>e.scrollTo({top:430,behavior:'smooth'}))});
await step('detalle',async()=>{await p.locator('.side').evaluate(e=>e.scrollTo({top:900,behavior:'smooth'}))});
await step('corte',async()=>{
  await p.locator('.side').evaluate(e=>{const t=document.getElementById('addCorte');e.scrollTo({top:t.offsetTop-260,behavior:'smooth'})});await W8(1000);
  await click('#addCorte');await W8(400);
  const d=await p.locator('.pin.dep').first().boundingBox();
  await p.mouse.move(d.x+d.width/2-80,d.y+d.height/2-10,{steps:25});await W8(250);await p.mouse.down();await W8(90);await p.mouse.up();
  await W8(800);await p.waitForFunction(()=>/Listo/.test(document.getElementById('status').textContent),null,{timeout:60000}).catch(()=>{});
  await p.locator('.side').evaluate(e=>e.scrollTo({top:0,behavior:'smooth'}));
},1200);
await step('confirmar',async()=>{await click('#save');await W8(600)});
// A partir de acá, la demo trabaja "con cuenta" contra la nube simulada
await p.evaluate(()=>{window.__nube={cambio(){},soloLectura(){return false},vista(){},puedeVeh(){return true}}});
let link='';
await step('enviar',async()=>{await click('#res [data-hwa]');await p.waitForSelector('[data-chcp]',{timeout:15000});link=await p.getAttribute('[data-chcp]','data-chcp');await W8(800);await goto('[data-chcp]')});
console.log('link chofer:',link);
await step('chofer',async()=>{await phone(link,'RUTAVIA CHOFER','La ruta en el celular del chofer','Sin instalar nada: abre el link y ve sus paradas en orden, con mapa y navegación.');
  await F().locator('article.stop').first().waitFor({timeout:15000});await W8(1200);await foto('lista');await click(F().locator('[data-vista=mapa]'));await W8(2200);await click(F().locator('[data-vista=lista]'))});
await step('empezar',async()=>{await click(F().locator('#empezar'));await W8(800)});
await step('avisar',async()=>{await phone(null,'AVISO AL CLIENTE','“Estoy llegando”','Un toque abre WhatsApp con el mensaje y el link de seguimiento ya escritos.');await click(F().locator('[data-avisar]'))});
await step('entrega',async()=>{{const s0=NUBE.viajes[0].datos.stops[0];await remito(s0.cli,(s0.dir||'').split(',').slice(0,2).join(','))}await phone(null,'PRUEBA DE ENTREGA','Foto, firma y listo','Cada parada queda confirmada con hora y ubicación. Sin papeles que se pierden.');
  await click(F().locator('.stop.next [data-conf]'));await W8(500);
  await click(F().locator('#iRec'));await F().locator('#iRec').pressSequentially('Laura, encargada',{delay:45});
  await F().locator('#iFoto').setInputFiles(fotoPath);await F().locator('#prevFoto:not([hidden])').waitFor({timeout:10000});await W8(400);
  const cv=F().locator('#firma');await cv.evaluate(e=>e.scrollIntoView({block:'center'}));await W8(300);const bb=await cv.boundingBox();
  await p.mouse.move(bb.x+30,bb.y+110);await p.mouse.down();
  for(let k=1;k<=40;k++){const t=k/40;await p.mouse.move(bb.x+30+t*250,bb.y+95-t*25+Math.sin(t*14)*28*(1-t*.4),{steps:2})}await p.mouse.up();await W8(400);
  await foto('entrega');await click(F().locator('#bGuardar'));await W8(900)});
await step('novedad',async()=>{await phone(null,'NOVEDADES EN RUTA','La oficina se entera al instante','Demoras, cortes, fallas: el viaje cambia de estado y aparece en el tablero.');
  await click(F().locator('[data-nov]'));await W8(400);await click(F().locator('[data-nmot="Demora por tránsito"]'));
  await click(F().locator('#nObs'));await F().locator('#nObs').pressSequentially('Corte en Av. Maipú, 20 minutos',{delay:40});await foto('novedad');await click(F().locator('#nGuardar'));await W8(900)});
const seg=NUBE.viajes[0]&&Object.values(NUBE.viajes[0].seg).slice(-1)[0];
await step('seguimiento',async()=>{await p.mouse.move(1100,690,{steps:12});await phone(link.replace(/chofer\/.*$/,'chofer/seguimiento.html#c='+seg),'SEGUIMIENTO PARA TU CLIENTE','“¿Cuándo llega mi pedido?”','Tu cliente ve su entrega, la hora estimada y el vehículo en el mapa. Sin ver a otros clientes.');await W8(1500);await foto('seguimiento')});
await step('vivo',async()=>{await p.evaluate(()=>document.getElementById('phone').classList.remove('on'));await W8(600);await click('[data-v=viajes]');
  await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await p.waitForSelector('#vivoMap',{timeout:15000}).catch(()=>console.log('sin mapa en vivo'));await W8(800);await goto('#vivoList [data-vrec]')},900);
await step('comprobante',async()=>{const vi=await p.evaluate(id=>__app.S.viajes.findIndex(v=>v.id===id),NUBE.viajes[0].datos.id);
  await p.evaluate(()=>{const s=document.getElementById('vfil');if(s){s.value='todos';s.dispatchEvent(new Event('change',{bubbles:true}))}});await W8(300);
  await click(`[data-vent="${vi}"]`);await W8(600);await p.locator('[data-cadj]').first().evaluate(e=>e.scrollIntoView({block:'center',inline:'center'}));await W8(500);await click('[data-cadj]');await p.waitForSelector('#dlgIn img',{timeout:10000}).catch(()=>{});await W8(2500);if(process.env.SHOTS)await p.screenshot({path:path.join(OUT,'s-adj.png')});
  await p.evaluate(()=>{const d=document.getElementById('dlg');if(d.open)d.close()})},800);
await step('indicadores',async()=>{await click('[data-v=kpi]');await W8(1500);await p.evaluate(()=>{const h=[...document.querySelectorAll('h3')].find(x=>/Por chofer/.test(x.textContent));if(h)h.scrollIntoView({block:'start',behavior:'smooth'})});await W8(1200);await p.mouse.wheel(0,-90);await W8(600);await goto(p.locator('h3:has-text("Por chofer")'))},900);
await step('fin',async()=>{await p.evaluate(()=>{document.getElementById('cap').style.opacity=0;const e=document.createElement('div');e.id='end';e.innerHTML='<h1>RUTAVIA</h1><p>Menos kilómetros, más entregas</p><small>Ruteador · App del chofer · Seguimiento para tu cliente</small><small>Probá la demo gratis en rutavia.com.ar</small>';document.body.appendChild(e);requestAnimationFrame(()=>e.classList.add('on'))})},1800);
const vid=p.video();await ctx.close();await b.close();srv.close();
fs.writeFileSync(path.join(OUT,'timeline.json'),JSON.stringify({video:await vid.path(),timeline},null,1));
console.log('ok',timeline.length);
})().catch(async e=>{console.error(e);try{await global.P.screenshot({path:path.join(OUT,"error.png")})}catch(x){}process.exit(1)});
