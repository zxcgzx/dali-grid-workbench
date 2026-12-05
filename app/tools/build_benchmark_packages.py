"""Package the shared File16 catalogue for same-origin downloads, without solving."""
from pathlib import Path
import io
import json
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from benchmark_model import create_package


def main():
    catalogue = json.loads((ROOT / 'data/file16-benchmark.json').read_text(encoding='utf-8'))
    case = json.loads((ROOT / 'data/case905.json').read_text(encoding='utf-8'))
    destination = ROOT / 'assets/benchmark-packages'
    destination.mkdir(parents=True, exist_ok=True)
    output = []
    for task in catalogue['cases']:
        raw = create_package(task['spec'], case)
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            if archive.testzip() is not None:
                raise ValueError('Package integrity failed: ' + task['id'])
            compile(archive.read('build.py'), task['id'] + '/build.py', 'exec')
            if task['spec']['benchmark']['kind'] == 'combination':
                request = json.loads(archive.read('solver-request.json'))
                if request['spec'] != task['spec'] or request['spec_hash'] != task['compiled']['spec_hash']:
                    raise ValueError('Combination package does not match its solver request')
            elif task['level'] == 'L-Bas':
                result = json.loads(archive.read('operating-result.json'))
                if result['id'] != task['id'] or result['parameter'] != task['parameter'] or result['calculation']['status'] != 'feasible':
                    raise ValueError('Parameter result does not match the model')
                if any(name.endswith('.mps') for name in archive.namelist()):
                    raise ValueError('A parameter result must not inherit another model matrix')
        target = destination / ('File16-' + task['id'] + '.zip')
        target.write_bytes(raw)
        output.append({'id': task['id'], 'bytes': len(raw)})
    print(json.dumps({'packages': output, 'solver_called': False}, ensure_ascii=False))


if __name__ == '__main__':
    main()
