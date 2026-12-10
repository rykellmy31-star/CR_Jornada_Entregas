# Original CR Entregas three-note signal; generated deterministically at build time.
import math, wave, struct
from pathlib import Path
rate=22050
out=Path('app/src/main/res/raw/offer_tone.wav')
out.parent.mkdir(parents=True,exist_ok=True)
notes=[(0.00,0.18,880),(0.32,0.18,1046.5),(0.64,0.65,1318.51)]
with wave.open(str(out),'wb') as f:
 f.setnchannels(1);f.setsampwidth(2);f.setframerate(rate)
 for i in range(rate*3):
  t=i/rate; v=0
  for start,duration,hz in notes:
   x=t-start
   if 0<=x<duration:
    envelope=min(1,x/.025,(duration-x)/.08)
    v=.60*max(0,envelope)*(math.sin(2*math.pi*hz*x)+.15*math.sin(4*math.pi*hz*x))
  f.writeframesraw(struct.pack('<h',int(32767*v)))
