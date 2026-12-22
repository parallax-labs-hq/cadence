# Makes the tall phone copies in src/assets/backgrounds-phone/: a wider part of the art
# than a plain phone crop shows, over a mirrored, blurred, darkened continuation of it.
# Originals are only read. Copy the printed numbers into src/lib/backgroundPlacement.ts.
# Run from the repo root: python3 scripts/phone-backgrounds.py   (needs Pillow)
from PIL import Image, ImageFilter, ImageChops
B='src/assets/backgrounds/'
FW,FH=1080,2160
# stem: (x0,x1 span of the original shown, center y of the art in the tall file)
S={'ap-net_lightning-title':(.0,1,.73),'ap-sec_neon-sign':(.02,.98,.73),'gta_elcamino':(.27,.85,0),
   'ap-csp_cadence_bg':(.27,.87,0),'ecs_cadence_bg':(.24,.76,0),'cadence_card-lanes':(.03,.61,0)}
def ramp(w,h,f):
    g=Image.new('L',(1,h)); g.putdata([int(255*max(0,min(1,f(y)))) for y in range(h)]); return g.resize((w,h))
for stem,(x0,x1,cy) in S.items():
    im=Image.open(B+stem+'.webp').convert('RGB'); W,H=im.size
    art=im.crop((round(x0*W),0,round(x1*W),H)); k=FW/art.width; h=round(H*k); art=art.resize((FW,h),Image.LANCZOS)
    top=round(cy*FH-h/2) if cy else 1900-h  # titles sit low; scenes end just above the bottom
    # mirrored tiles above and below
    base=Image.new('RGB',(FW,FH)); fl=art.transpose(Image.FLIP_TOP_BOTTOM)
    y=top; f=True
    while y>0: y-=h; base.paste(fl if f else art,(0,y)); f=not f
    y=top+h; f=True
    while y<FH: base.paste(fl if f else art,(0,y)); y+=h; f=not f
    base.paste(art,(0,top))
    q=base.resize((FW//4,FH//4)); b1=q.filter(ImageFilter.GaussianBlur(5)).resize((FW,FH)); b2=q.filter(ImageFilter.GaussianBlur(22)).resize((FW,FH))
    d=lambda y: max(top-y, y-(top+h), 0)
    fill=Image.composite(b2,b1,ramp(FW,FH,lambda y:d(y)/260))
    out=Image.composite(fill,base,ramp(FW,FH,lambda y:min(1,max(0,(max(top+90-y,y-(top+h-90)))/90))))
    dark=ramp(FW,FH,lambda y:1-.6*min(1,d(y)/500))
    out=ImageChops.multiply(out,Image.merge('RGB',[dark]*3))
    out.save(f'src/assets/backgrounds-phone/{stem}.webp',quality=74,method=6)
    print(stem,dict(x=round(-x0*W*k,1),y=top,scale=round(k,5)),FW,FH)
