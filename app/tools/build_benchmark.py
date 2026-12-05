"""Rebuild the shared model catalogue from File16 evidence, without a solver."""
from pathlib import Path
import json
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from benchmark_model import build_catalog


def main():
    evidence = json.loads((ROOT / 'data/file16-evidence.json').read_text(encoding='utf-8'))
    case = json.loads((ROOT / 'data/case905.json').read_text(encoding='utf-8'))
    catalog = build_catalog(evidence, case)
    (ROOT / 'data/file16-benchmark.json').write_bytes((json.dumps(catalog, ensure_ascii=False, indent=2) + '\n').encode('utf-8'))
    scenarios = [{key: entry[key] for key in ['id', 'level', 'title', 'prompt']} for entry in catalog['cases']]
    (ROOT / 'data/scenarios.json').write_bytes((json.dumps(scenarios, ensure_ascii=False, indent=2) + '\n').encode('utf-8'))
    print(json.dumps({'cases': len(scenarios), 'levels': sorted({x['level'] for x in scenarios}),
                      'answers': sum(bool(x.get('reference_result')) for x in catalog['cases']),
                      'solver_called': False}, ensure_ascii=False))


if __name__ == '__main__':
    main()
