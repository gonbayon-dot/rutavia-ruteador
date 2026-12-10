# Música de fondo original para el video (generada acá, sin samples ni derechos de terceros).
# Pad cálido + arpegio suave + pulso leve, progresión Do - Sol - Lam - Fa a 96 bpm.
# Uso: python video/musica.py SEGUNDOS salida.wav
import sys, wave, numpy as np
SR=44100; dur=float(sys.argv[1]) if len(sys.argv)>1 else 160; out=sys.argv[2] if len(sys.argv)>2 else 'video/out/musica.wav'
bpm=96; beat=60/bpm; bar=4*beat
n=int(dur*SR); t=np.arange(n)/SR; L=np.zeros(n); R=np.zeros(n)
hz=lambda m:440*2**((m-69)/12)
acordes=[[48,55,60,64,67],[43,55,59,62,67],[45,57,60,64,69],[41,53,57,60,65]]  # C G Am F
arp=[[72,76,79,76],[71,74,79,74],[72,76,81,76],[69,72,77,72]]
def lp(x,a):  # filtro pasa bajos de un polo
    y=np.empty_like(x);s=0.0
    for i in range(len(x)):
        s+=a*(x[i]-s);y[i]=s
    return y
def env(m,att,rel,length):
    e=np.ones(m);a=min(m,int(att*SR));e[:a]=np.linspace(0,1,a)
    r=min(m,int(rel*SR));e[-r:]*=np.linspace(1,0,r);return e
k=0;pos=0.0
while pos<dur:
    ch=acordes[k%4];seg=2*bar;i0=int(pos*SR);i1=min(n,int((pos+seg+1.2)*SR));m=i1-i0
    if m<=0:break
    tt=np.arange(m)/SR;pad=np.zeros(m)
    for j,note in enumerate(ch):
        f=hz(note)
        for det in (-0.12,0.12):
            ff=f*2**(det/12)
            pad+=(np.sin(2*np.pi*ff*tt)+0.35*np.sin(4*np.pi*ff*tt)+0.12*np.sin(6*np.pi*ff*tt))/len(ch)
    pad*=env(m,1.2,1.4,m)*0.16*(1+0.08*np.sin(2*np.pi*0.25*tt))
    L[i0:i1]+=pad*0.9;R[i0:i1]+=pad*1.0
    # bajo
    fb=hz(ch[0]-12);b=np.sin(2*np.pi*fb*tt)*env(m,0.05,1.0,m)*0.10;L[i0:i1]+=b;R[i0:i1]+=b
    # arpegio en corcheas, entra después de 2 compases del inicio
    if pos>=2*bar:
        for q in range(16):
            ts=pos+q*beat/2
            if ts>=dur:break
            a0=int(ts*SR);ln=min(int(1.1*SR),n-a0);tq=np.arange(ln)/SR;f=hz(arp[k%4][q%4])
            v=(np.sin(2*np.pi*f*tq)+0.2*np.sin(4*np.pi*f*tq))*np.exp(-tq*5.5)*0.055*(1.0 if q%2==0 else 0.75)
            pan=0.35 if q%2 else -0.35
            L[a0:a0+ln]+=v*(1-pan);R[a0:a0+ln]+=v*(1+pan)
    # pulso suave (bombo blando) en 1 y 3 desde el compás 4
    if pos>=4*bar-0.01:
        for q in (0,2,4,6):
            ts=pos+q*beat
            if ts>=dur:break
            a0=int(ts*SR);ln=min(int(0.35*SR),n-a0);tq=np.arange(ln)/SR
            v=np.sin(2*np.pi*(55+70*np.exp(-tq*30))*tq)*np.exp(-tq*9)*0.13
            L[a0:a0+ln]+=v;R[a0:a0+ln]+=v
    pos+=seg;k+=1
# suavizado y eco tipo sala
L=lp(L,0.35);R=lp(R,0.35)
for d,g in ((0.11,0.25),(0.23,0.16),(0.37,0.1)):
    s=int(d*SR);L[s:]+=R[:-s]*g;R[s:]+=L[:-s]*g*0.9
fade=np.ones(n);fi=int(2*SR);fo=int(4*SR);fade[:fi]=np.linspace(0,1,fi);fade[-fo:]=np.linspace(1,0,fo)
L*=fade;R*=fade;pk=max(np.abs(L).max(),np.abs(R).max());L=L/pk*0.8;R=R/pk*0.8
data=(np.stack([L,R],1)*32767).astype('<i2')
with wave.open(out,'wb') as w:
    w.setnchannels(2);w.setsampwidth(2);w.setframerate(SR);w.writeframes(data.tobytes())
print('musica',out,round(dur,1),'s')
