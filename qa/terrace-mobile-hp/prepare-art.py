from zipfile import ZipFile
from pathlib import Path
import io,hashlib,sys
from PIL import Image
handoff=Path(sys.argv[1])
additional=Path(sys.argv[2])
dest=Path(sys.argv[3])
dest.mkdir(parents=True,exist_ok=True)
def emit(name,data):
    out=dest/name
    out.write_bytes(data)  # Only the QA filename extension differs; PNG masters are not re-encoded.
    return hashlib.sha256(data).hexdigest()
with ZipFile(handoff) as outer:
    z=ZipFile(io.BytesIO(outer.read('仙緣梯田_25張素材.zip')))
    for entry in z.namelist():
        if entry.endswith(('_手機版.png','_電腦版.png')):
            ix=entry.split('_',1)[0]
            suffix='mobile' if entry.endswith('_手機版.png') else 'desktop'
            data=z.read(entry)
            img=Image.open(io.BytesIO(data))
            assert 0.56<img.width/img.height<0.57 if suffix=='mobile' else 1.76<img.width/img.height<1.79,entry
            name=f'{ix}-{suffix}.webp'
            print(emit(name,data),name)
    treasure=ZipFile(io.BytesIO(outer.read('仙緣珍藏_七件素材.zip')))
    name='treasure-platform.webp'
    print(emit(name,treasure.read('仙緣珍藏平台.png')),name)
with ZipFile(additional) as tiles:
    for entry in tiles.namelist():
        if entry.startswith(('art-output/webp/terrain-','art-output/webp/crack-')) and entry.endswith('.webp'):
            name=Path(entry).name
            print(emit(name,tiles.read(entry)),name)
assert sum(1 for x in dest.glob('[0-9][0-9]-*.webp'))==24
