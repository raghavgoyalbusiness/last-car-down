# decode an image to raw RGBA for the KTX2 encoder: <w uint32 LE><h uint32 LE><RGBA bytes>   python -I rgba.py in out [max_side] [swizzle]
# swizzle 'xxxy' puts a normal map's X in RGB and Y in alpha, the layout ETC1S compresses well (each gets its own slice)
import sys, struct
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGBA'); m = int(sys.argv[3]) if len(sys.argv) > 3 else 0
if m and max(im.size) > m: s = m / max(im.size); im = im.resize((max(4, round(im.size[0] * s)), max(4, round(im.size[1] * s))), Image.LANCZOS)
if len(sys.argv) > 4 and sys.argv[4] == 'xxxy': r, g, b, a = im.split(); im = Image.merge('RGBA', (r, r, r, g))
open(sys.argv[2], 'wb').write(struct.pack('<II', *im.size) + im.tobytes())
