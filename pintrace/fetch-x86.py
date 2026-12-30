"""Extract only the pinned upstream folder project into a new lab directory."""
import hashlib
from io import BytesIO
from pathlib import Path
import sys
import urllib.request
from zipfile import ZipFile

url = ('https://raw.githubusercontent.com/easyeda/easyeda-viewer/'
       '6afb7258e8e46bd636240e8113a48a883f9488f8/samples/X86-PC-eprj3/X86-PC-eprj3.zip')
expected = '1d4517258ff1e59cd312098f3561fce3a69f0df4a70e51e5ca6bd6ee36fe00a9'

if __name__ == '__main__':
    root = Path(sys.argv[1])
    if len(sys.argv) > 2:
        data = Path(sys.argv[2]).read_bytes()
    else:
        with urllib.request.urlopen(url, timeout=180) as response:
            data = response.read()
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError('X86-PC archive does not match the pinned sample')
    root.mkdir(parents=True)
    with ZipFile(BytesIO(data)) as z:
        for item in z.infolist():
            if item.filename.endswith(('.eprj3', '.epcb2', '.esch2', '.ecfg')):
                z.extract(item, root)
    print(root)
