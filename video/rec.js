// Graba el video demo del ruteador con mapa real y deja la línea de tiempo para la narración.
const {chromium}=require('playwright');const fs=require('fs');const path=require('path');const {execSync}=require('child_process');
const V=__dirname,ROOT=path.join(V,'..'),OUT=path.join(V,'out');fs.mkdirSync(OUT,{recursive:true});
const N=JSON.parse(fs.readFileSync(path.join(V,'narracion.json'),'utf8'));
const dur=id=>{try{return parseFloat(execSync(`ffprobe -v error -show_entries format=duration -of csv=p=0 "${path.join(OUT,id+'.wav')}"`).toString())*1000}catch(e){return 3000}};
const W=1280,H=720,timeline=[];
(async()=>{
const b=await chromium.launch();
const ctx=await b.newContext({viewport:{width:W,height:H},recordVideo:{dir:path.join(OUT,'raw'),size:{width:W,height:H}},colorScheme:'light',acceptDownloads:true,locale:'es-AR',timezoneId:'America/Argentina/Buenos_Aires'});
const p=await ctx.newPage();const T0=Date.now();
p.on('pageerror',e=>console.log('PAGEERR',e.message));
await p.addInitScript(()=>{addEventListener('DOMContentLoaded',()=>{
  const st=document.createElement('style');st.textContent=`
  #cap{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:5000;background:rgba(14,27,46,.94);color:#fff;font:500 19px/1.35 Inter,sans-serif;padding:12px 22px;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.35);width:max-content;max-width:1080px;text-align:center;transition:opacity .3s}
  #cap b{color:#22c7f0;font-family:Montserrat,sans-serif;margin-right:10px;font-weight:800}
  #cur{position:fixed;width:22px;height:22px;border-radius:50%;background:rgba(34,199,240,.35);border:2px solid #0a7fa0;z-index:6000;pointer-events:none;transform:translate(-50%,-50%);transition:transform .12s;left:-50px}
  #cur.dn{transform:translate(-50%,-50%) scale(.7);background:rgba(34,199,240,.75)}
  #ov{position:fixed;inset:0;z-index:4500;background:rgba(14,27,46,.82);display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity .5s;pointer-events:none}
  #ov.on{opacity:1}#ov img{height:92%;max-width:none!important;box-shadow:0 12px 50px rgba(0,0,0,.5);border-radius:4px}
  #end{position:fixed;inset:0;z-index:7000;background:#0e1b2e;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;opacity:0;transition:opacity .6s;font-family:Inter,sans-serif}
  #end.on{opacity:1}#end h1{font:800 64px Montserrat,sans-serif;margin:0;letter-spacing:.02em}#end p{margin:0;font-size:26px;color:#22c7f0;font-weight:600}#end small{font-size:20px;color:#9fb0c4}`;
  document.head.appendChild(st);
  const c=document.createElement('div');c.id='cap';c.style.opacity=0;document.body.appendChild(c);
  const cu=document.createElement('div');cu.id='cur';document.body.appendChild(cu);
  addEventListener('mousemove',e=>{cu.style.left=e.clientX+'px';cu.style.top=e.clientY+'px'},true);
  addEventListener('mousedown',()=>cu.classList.add('dn'),true);addEventListener('mouseup',()=>cu.classList.remove('dn'),true);
})});
await p.goto('file://'+path.join(ROOT,'index.html')+'?demo');
await p.waitForFunction(()=>/Listo/.test(document.getElementById('status').textContent),null,{timeout:90000}).catch(()=>console.log('no Listo'));
console.log('modo:',await p.textContent('#mode'));
await p.waitForTimeout(1500);
const W8=ms=>p.waitForTimeout(ms);
const goto=async sel=>{const l=p.locator(sel).first();await l.scrollIntoViewIfNeeded();const bb=await l.boundingBox();await p.mouse.move(bb.x+bb.width/2,bb.y+bb.height/2,{steps:18});await W8(200)};
const click=async sel=>{await goto(sel);await p.mouse.down();await W8(90);await p.mouse.up()};
// cada paso: muestra el subtítulo, marca el tiempo, hace las acciones y espera a que termine la locución
const step=async(id,fn,extra=600)=>{const s=N.find(x=>x.id===id);const t=Date.now();timeline.push({id,ms:t-T0});
  await p.evaluate(([n,tx])=>{const c=document.getElementById('cap');c.innerHTML=(n?'<b>'+n+'</b>':'')+tx;c.style.opacity=1},[s.n,s.t]);
  if(fn)await fn();const left=dur(id)+extra-(Date.now()-t);if(left>0)await W8(left)};
await p.mouse.move(640,400);
await step('intro',null,900);
await step('clientes',async()=>{await click('[data-v=clientes]');await W8(800)});
await step('depositos',async()=>{await click('[data-v=depositos]')});
await step('vehiculos',async()=>{await click('[data-v=vehiculos]');await W8(2500);await p.mouse.wheel(0,380)});
await step('tarifas',async()=>{await click('[data-v=tarifas]')});
await step('importar',async()=>{await click('[data-v=pedidos]');await W8(500);await goto('#v-pedidos .impbar label');await p.mouse.down();await p.mouse.up();await p.setInputFiles('[data-imp=ped]',path.join(V,'ped.csv'))});
await step('pedido',async()=>{await click('[data-icancel=ped]');await W8(400);await click('[data-lines]')});
await step('armar',async()=>{await click('[data-v=plan]');await W8(900);await click('#go');await p.waitForFunction(()=>/Listo/.test(document.getElementById('status').textContent),null,{timeout:60000}).catch(()=>{})});
await step('reglas',async()=>{await p.locator('.side').evaluate(e=>e.scrollTo({top:430,behavior:'smooth'}))});
await step('detalle',async()=>{await p.locator('.side').evaluate(e=>e.scrollTo({top:900,behavior:'smooth'}))});
await step('corte',async()=>{
  await p.locator('.side').evaluate(e=>{const t=document.getElementById('addCorte');e.scrollTo({top:t.offsetTop-260,behavior:'smooth'})});await W8(1000);
  await click('#addCorte');await W8(400);
  const d=await p.locator('.pin.dep').first().boundingBox();
  await p.mouse.move(d.x+d.width/2-80,d.y+d.height/2-10,{steps:25});await W8(250);await p.mouse.down();await W8(90);await p.mouse.up();
  await W8(800);await p.waitForFunction(()=>/Listo/.test(document.getElementById('status').textContent),null,{timeout:60000}).catch(()=>{});
  await p.locator('.side').evaluate(e=>e.scrollTo({top:0,behavior:'smooth'}));
},1200);
await step('confirmar',async()=>{await click('#save')});
await step('pdf',async()=>{
  const [dl]=await Promise.all([p.waitForEvent('download'),p.locator('#res [data-hpdf]').first().click()]);
  const pdf=path.join(OUT,'hoja.pdf');await dl.saveAs(pdf);execSync(`pdftoppm -png -r 110 -f 1 -l 1 "${pdf}" "${path.join(OUT,'hoja')}"`);
  const img='data:image/png;base64,'+fs.readFileSync(path.join(OUT,'hoja-1.png')).toString('base64');
  await p.evaluate(src=>{const o=document.createElement('div');o.id='ov';o.innerHTML='<img src="'+src+'">';document.body.appendChild(o);requestAnimationFrame(()=>o.classList.add('on'))},img);
},800);
await step('enviar',async()=>{await p.evaluate(()=>document.getElementById('ov').classList.remove('on'));await W8(500);await click('[data-v=viajes]')});
await step('fin',async()=>{await p.evaluate(()=>{document.getElementById('cap').style.opacity=0;const e=document.createElement('div');e.id='end';e.innerHTML='<h1>RUTAVIA</h1><p>Menos kilómetros, más entregas</p><small>Probá la demo gratis</small>';document.body.appendChild(e);requestAnimationFrame(()=>e.classList.add('on'))})},1800);
const vid=p.video();await ctx.close();await b.close();
fs.writeFileSync(path.join(OUT,'timeline.json'),JSON.stringify({video:await vid.path(),timeline},null,1));
console.log('ok',timeline.length);
})().catch(e=>{console.error(e);process.exit(1)});
