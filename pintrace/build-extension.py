"""Build the offline EasyEDA Pro package. No SDK install or network required."""
from pathlib import Path
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parent
scripts = ['copper', 'pcb', 'chain', 'intent', 'engine', 'joint', 'editor', 'extension/menu']


def bundle():
    body = '\n;\n'.join((root / (s + '.js')).read_text(encoding='utf8') for s in scripts)
    return ("var edaEsbuildExportName=(function(module,require){\n" + body +
            "\nreturn PinTraceMenu;\n})();\n")


def build(output):
    with ZipFile(output, 'x') as z:
        for name, data in [('extension.json', (root / 'extension/extension.json').read_text(encoding='utf8')),
                           ('dist/index.js', bundle()),
                           ('LICENSE', (root.parent / 'LICENSE').read_text(encoding='utf8'))]:
            info = ZipInfo(name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            z.writestr(info, data.encode('utf8'), compress_type=ZIP_DEFLATED)


if __name__ == '__main__':
    build(sys.argv[1] if len(sys.argv) > 1 else 'PinTrace.eext')
