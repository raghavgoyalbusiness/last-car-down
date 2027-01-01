# resize a picture for a packed model: python -I shrink.py in out max_side (webp|raw) [quality]
# raw writes <w uint32 LE><h uint32 LE><RGBA bytes> for the KTX2 encoder
import sys, struct
from PIL import Image
src, out, m, fmt = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]; q = int(sys.argv[5]) if len(sys.argv) > 5 else 88
im = Image.open(src); im = im.convert('RGBA' if im.mode in ('RGBA', 'LA', 'P') else 'RGB')
if max(im.size) > m: s = m / max(im.size); im = im.resize((max(4, round(im.size[0] * s)), max(4, round(im.size[1] * s))), Image.LANCZOS)
if fmt == 'raw': im = im.convert('RGBA'); open(out, 'wb').write(struct.pack('<II', *im.size) + im.tobytes())
else: im.save(out, 'WEBP', quality=q, method=6, exact=True)
