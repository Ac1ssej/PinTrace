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
project = '--project' in sys.argv
args = [arg for arg in sys.argv[1:] if arg!='--project']
root = Path(args[0]) if args else Path(__file__).resolve().parents[1]/'.local-check'
if project:
    files = {k:v for k,v in files.items() if k.startswith('RA6E2-eprj3/')}
    files.update({'RA6E2-eprj3/'+k:v for k,v in {
        'RA6E2.eprj3':'a4b1f839d15161699fb45189b556bd2dc7ce4ab0a65726cb2833e0cefaf7222a',
        'panel/Panel1.epan2':'45fdd150d9c3249c363d13b59b6a17c341b9ca3f2cc4e2ab657c15b1b1784992',
        'sch/Schematic1/P1.esch2':'ecb4666f49c29286117ddb1d373ccae57e73bc3872a2a91a4a5236a2de0cce05',
        'sch/Schematic1/Schematic1.ecfg':'43f565a2c0c13e42d428c5b935bdadff0f89ed164f95df5a9979ad06816168f3',
        'sch/Schematic2/P1.esch2':'a0c0f029a0d715c8d7082b00fc71b49842cc8b2e27e7ae2a007eacb8809298f9',
        'sch/Schematic2/Schematic2.ecfg':'65831db3c4b3142ad74fd148fe3a6c19d98cbf91135c09d08f5a43aa3e33c85e',
        'sch/Simulation1/Simulation1.ecfg':'ca2348d865e316b7e85c671adf4e4f73414ac6bbaac5a7497703864d7c2ca820',
        'sch/Simulation1/Simulide1.esch2':'318156431dc70ffd17cc2141f043d5aa1972964f3887b78e4a38a470bb79427d',
        'sch/Simulation2/NGspice1.esch2':'3a1c2a27becbf1cfb5cb4bdcff5b5320ef0b3e2577c8ad804f8f1ce046aad142',
        'sch/Simulation2/Simulation2.ecfg':'03c20e13ed93a1d3371e81e8b80c7ecc1c673ac090c142656d4f3d0c5134a704',
    }.items()})

def fetch(relative):
    folder = root/'h610' if relative.startswith('H610') else root
    dest = root/'RA6E2'/relative.split('/',1)[1] if project else folder/Path(relative).name
    dest.parent.mkdir(exist_ok=True,parents=True)
    expected = files[relative]
    if dest.exists():
        if hashlib.sha256(dest.read_bytes()).hexdigest()!=expected:
            raise ValueError(f'Existing file differs, refusing to overwrite {dest}')
    else:
        urls = [f'https://raw.githubusercontent.com/easyeda/easyeda-viewer/{ref}/samples/{relative}'
                for ref in [revision,'main']]
        urls.append(f'https://cdn.jsdelivr.net/gh/easyeda/easyeda-viewer@{revision}/samples/{relative}')
        for url in urls:
            try:
                with urllib.request.urlopen(url,timeout=50) as response:
                    data=response.read(42_000_000)
                if hashlib.sha256(data).hexdigest()!=expected:
                    raise ValueError(f'Sample digest mismatch for {relative}')
                with dest.open('xb') as out:
                    out.write(data)
                break
            except (OSError,ValueError):
                if url==urls[-1]:
                    raise
    print('Verified',dest)

with ThreadPoolExecutor(3) as executor:
    list(executor.map(fetch,files))
