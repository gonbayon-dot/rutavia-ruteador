# Genera muestras cortas de voz (con la música de fondo) para elegir la locución del video.
import json, subprocess, os
os.makedirs('video/muestras', exist_ok=True); os.makedirs('video/out', exist_ok=True)
N = {s['id']: s['t'] for s in json.load(open('video/narracion.json', encoding='utf-8'))}
texto = N['intro'] + ' ' + N['entrega']
VOCES = [('es-AR-ElenaNeural','+0%'),('es-AR-TomasNeural','+0%'),('es-MX-DaliaNeural','+0%'),('es-MX-JorgeNeural','+0%'),
         ('es-US-PalomaNeural','+0%'),('es-CO-SalomeNeural','+0%'),('es-ES-XimenaMultilingualNeural','+0%'),('es-ES-ElviraNeural','+0%')]
subprocess.run(['python','video/musica.py','40','video/out/musica-muestra.wav'],check=True)
for k,(v,r) in enumerate(VOCES,1):
    mp3=f'video/out/m-{v}.mp3'
    if subprocess.run(['edge-tts','--voice',v,f'--rate={r}','--text',texto,'--write-media',mp3]).returncode: print('sin voz',v); continue
    out=f'video/muestras/{k:02d}-{v.replace("Neural","").replace("Multilingual","")}.mp3'
    f=('[0:a]aresample=48000,adelay=1500|1500,apad=pad_dur=2,asplit=2[v1][v2];'
       '[1:a]aresample=48000,volume=0.16[m];[m][v2]sidechaincompress=threshold=0.02:ratio=6:attack=30:release=600[d];'
       '[v1][d]amix=inputs=2:normalize=0:duration=first,loudnorm=I=-16:TP=-1.5:LRA=11')
    subprocess.run(['ffmpeg','-v','error','-y','-i',mp3,'-i','video/out/musica-muestra.wav','-filter_complex',f,'-ac','2','-b:a','128k',out],check=True)
    print('ok',out)
