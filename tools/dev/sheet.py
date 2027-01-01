"""contact sheet: sheet.py out.png cols width file..."""
import sys; from PIL import Image
out,c,w=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]); L=[Image.open(f).convert('RGB') for f in sys.argv[4:]]; h=max(int(i.height*w/i.width) for i in L)
o=Image.new('RGB',(c*w,-(-len(L)//c)*h)); [o.paste(i.resize((w,int(i.height*w/i.width)),1),((k%c)*w,(k//c)*h)) for k,i in enumerate(L)]; o.save(out)
