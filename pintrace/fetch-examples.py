"""Optional sample download. Reads public PCB files only and checks pinned digests."""
import hashlib
from pathlib import Path
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

revision = '6afb7258e8e46bd636240e8113a48a883f9488f8'
files = {
    'RA6E2-eprj3/pcb/PCB1.epcb2': '6b115e6b10ff2d6b0508b108bd6fa189b7a0143444cbf2a65760c7d41002a84f',
    'RA6E2-eprj3/pcb/PCB1_1.epcb2': '0d59ae45be25e6246257ae5cf0502b7adf1e5f06e24a8183c4fe8f1c22ef4f4f',
    'RA6E2-eprj3/pcb/PCB2.epcb2': 'b397d46b568a09f6f320fa3c85cfc04f8d581157b8225bfb5b79c50cb2985ba3',
    'RA6E2-eprj3/pcb/PCB3.epcb2': '1acde2f870ec1f1be935b5ffb0c300b817afe290c08bf26c2451dc982a90ec7f',
    'H610-eprj3/pcb/PCB.epcb2': '176aa4d6f7b84aac623b2735dcd61404f0028f4986656bde767536b030eb47c8',
    'X86-PC-eprj3/pcb/PCB.epcb2': '9abe04a1c69404883698c2c743ec58fa5d64f05d12e667b0e1381b68d831c101',
}
root = Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).resolve().parents[1]/'.local-check'

def fetch(relative):
    folder = root/'h610' if relative.startswith('H610') else root
    folder.mkdir(exist_ok=True,parents=True)
    dest = folder/Path(relative).name
    expected = files[relative]
    if dest.exists():
        if hashlib.sha256(dest.read_bytes()).hexdigest()!=expected:
            raise ValueError(f'Existing file differs, refusing to overwrite {dest}')
    else:
        for ref in [revision,'main']:
            url=f'https://raw.githubusercontent.com/easyeda/easyeda-viewer/{ref}/samples/{relative}'
            try:
                with urllib.request.urlopen(url,timeout=50) as response:
                    data=response.read(42_000_000)
                if hashlib.sha256(data).hexdigest()!=expected:
                    raise ValueError(f'Sample digest mismatch for {relative}')
                with dest.open('xb') as out:
                    out.write(data)
                break
            except (OSError,ValueError):
                if ref=='main':
                    raise
    print('Verified',dest)

with ThreadPoolExecutor(3) as executor:
    list(executor.map(fetch,files))
