// Une el video grabado con la locución de cada paso, en el momento en que aparece su subtítulo.
const fs=require('fs');const path=require('path');const {execFileSync}=require('child_process');
const V=__dirname,OUT=path.join(V,'out'),ROOT=path.join(V,'..');
const {video,timeline}=JSON.parse(fs.readFileSync(path.join(OUT,'timeline.json'),'utf8'));
const args=['-y','-i',video];
timeline.forEach(t=>args.push('-i',path.join(OUT,t.id+'.wav')));
const parts=timeline.map((t,i)=>`[${i+1}:a]aresample=48000,adelay=${Math.max(0,t.ms)}|${Math.max(0,t.ms)}[a${i}]`);
const filter=parts.join(';')+';'+timeline.map((t,i)=>`[a${i}]`).join('')+`amix=inputs=${timeline.length}:normalize=0,highpass=f=70,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[aout]`;
args.push('-filter_complex',filter,'-map','0:v','-map','[aout]','-c:v','libx264','-preset','slow','-crf','23','-pix_fmt','yuv420p','-c:a','aac','-b:a','128k','-movflags','+faststart','-shortest',path.join(ROOT,'demo.mp4'));
execFileSync('ffmpeg',args,{stdio:'inherit'});
const mid=timeline.find(t=>t.id==='entrega')||timeline[Math.floor(timeline.length/2)];
execFileSync('ffmpeg',['-y','-ss',String((mid.ms+4000)/1000),'-i',path.join(ROOT,'demo.mp4'),'-frames:v','1','-q:v','3',path.join(ROOT,'demo-poster.jpg')],{stdio:'inherit'});
console.log('demo.mp4 listo');
