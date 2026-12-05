"""Check the shipped Python runtime without dependencies or external services.

Run against this checkout or an extracted release:
    python3 tests/local-runtime.test.py [project-root]
"""
from __future__ import annotations

import argparse
from collections import deque
import hashlib
from html.parser import HTMLParser
import io
import json
import math
from pathlib import Path
import queue
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile


NETWORK_MARKER = "LOCAL_RUNTIME_FORBIDDEN_CONNECTION"
BOOTSTRAP = """
import runpy, sys
from pathlib import Path

def deny_outbound_connections(event, args):
    if event == 'socket.connect':
        print('LOCAL_RUNTIME_FORBIDDEN_CONNECTION', flush=True)
        raise RuntimeError('Outbound connections are disabled during runtime checks')

sys.addaudithook(deny_outbound_connections)
entry = str(Path(sys.argv[1]).resolve())
sys.path.insert(0, str(Path(entry).parent))
sys.argv = [entry, '--port', '0', '--no-open']
runpy.run_path(entry, run_name='__main__')
"""


class IndexAssets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        key = 'href' if tag == 'link' else 'src' if tag in {'script', 'img'} else None
        if key and attrs.get(key):
            self.urls.append(attrs[key])


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def check_runtime(project_root):
    app = project_root / 'app'
    version = json.loads((project_root / 'package.json').read_text(encoding='utf-8'))['version']
    process = subprocess.Popen(
        [sys.executable, '-S', '-u', '-c', BOOTSTRAP, str(app / 'server.py')],
        cwd=project_root,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding='utf-8',
        errors='replace',
        bufsize=1,
    )
    lines = queue.Queue()
    log = deque(maxlen=80)

    def collect_output():
        for line in process.stdout:
            text = line.rstrip()
            log.append(text)
            lines.put(text)

    reader = threading.Thread(target=collect_output, daemon=True)
    reader.start()
    deadline = time.monotonic() + 45
    counts = {}
    try:
        startup_deadline = time.monotonic() + 10
        base = None
        while base is None:
            remaining = startup_deadline - time.monotonic()
            require(remaining > 0, 'Server did not start within 10 seconds')
            try:
                line = lines.get(timeout=remaining)
            except queue.Empty:
                raise AssertionError('Server did not report its loopback URL: ' + ' | '.join(log)) from None
            match = re.search(r'http://127\.0\.0\.1:(\d+)\b', line)
            if match:
                base = match[0]
                require(0 < int(match[1]) < 65536, 'Invalid runtime port')

        # Ignore host proxy configuration; every test request stays on loopback.
        client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        token = None

        def request(path, body=None, expected=200, max_bytes=16_000_000):
            remaining = deadline - time.monotonic()
            require(remaining > 0, 'Runtime checks exceeded 45 seconds')
            headers = {}
            payload = None
            if body is not None:
                headers = {'Content-Type': 'application/json', 'X-Platform-Token': token}
                payload = json.dumps(body, ensure_ascii=False).encode('utf-8')
            req = urllib.request.Request(base + path, data=payload, headers=headers)
            try:
                response = client.open(req, timeout=min(5, remaining))
            except urllib.error.HTTPError as error:
                response = error
            with response:
                raw = response.read(max_bytes + 1)
                require(len(raw) <= max_bytes, 'Response too large: ' + path)
                require(response.status == expected,
                        path + ': expected HTTP ' + str(expected) + ', got ' + str(response.status))
                return response.headers, raw

        def api(path, body=None, max_bytes=16_000_000):
            headers, raw = request(path, body, max_bytes=max_bytes)
            require(headers.get_content_type() == 'application/json', 'Expected JSON: ' + path)
            result = json.loads(raw)
            require(not (isinstance(result, dict) and result.get('error')), 'API returned an error: ' + path)
            return result

        session = api('/api/session')
        require(session['version'] == version + '-ad', 'Runtime version differs from package.json')
        token = session['token']
        require(isinstance(token, str) and bool(token), 'Missing runtime session token')

        _, index = request('/')
        parser = IndexAssets()
        parser.feed(index.decode('utf-8'))
        assets = sorted(set(parser.urls))
        require(bool(assets), 'The entry page has no static assets')
        for asset in assets:
            parsed = urllib.parse.urlsplit(asset)
            require(not parsed.scheme and not parsed.netloc, 'Entry page requires an external asset')
            path = urllib.parse.urlsplit(urllib.parse.urljoin(base + '/', asset))
            request(path.path + ('?' + path.query if path.query else ''))
        counts['static_assets'] = len(assets)

        package_dir = app / 'assets' / 'benchmark-packages'
        packages = sorted(package_dir.glob('*.zip'))
        scenario_ids = {task['id'] for task in json.loads((app / 'data/scenarios.json').read_text(encoding='utf-8'))}
        expected_names = {'File16-' + name + '.zip' for name in scenario_ids}
        require({path.name for path in packages} == expected_names, 'The release must include every model package')
        for package in packages:
            headers, raw = request('/' + package.relative_to(app).as_posix())
            require(headers.get_content_type() == 'application/zip', 'Incorrect ZIP content type: ' + package.name)
            require(raw == package.read_bytes(), 'Downloaded ZIP differs from disk: ' + package.name)
            with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                require(archive.testzip() is None, 'ZIP failed CRC verification: ' + package.name)
                if package.stem.startswith('File16-C'):
                    require(set(archive.namelist()) == {'build.py', 'model-spec.json', 'compiled-model.json', 'solver-request.json'},
                            'Combination package must contain only the current model and solver request')
                    request_data = json.loads(archive.read('solver-request.json'))
                    require(request_data['spec']['benchmark']['id'] == package.stem.removeprefix('File16-')
                            and request_data['spec_hash'] == json.loads(archive.read('compiled-model.json'))['spec_hash'],
                            'Combination package is not bound to the requested model')
                if package.stem.startswith('File16-BAS-'):
                    parameter_record = json.loads(archive.read('operating-result.json'))
                    require(parameter_record['id'] == package.stem.removeprefix('File16-'),
                            'Parameter package contains another task result: ' + package.name)
                    require(parameter_record['reference_result']['result_kind'] == 'parameter_recalculation',
                            'Parameter package is missing its own calculation: ' + package.name)
                    require(not any(name.endswith('.mps') or 'benchmark/verified/Q' in name for name in archive.namelist()),
                            'Parameter package contains a different business task matrix: ' + package.name)
        counts['model_packages'] = len(packages)

        _, raw = request('/data/file16-operating-results.json')
        workflow = (app / 'operating-workflow.js').read_text(encoding='utf-8')
        fingerprint = re.search(r"\bDATA_SHA256\s*=\s*['\"]([0-9a-f]{64})['\"]", workflow)
        require(fingerprint is not None, 'Missing operating data fingerprint')
        require(hashlib.sha256(raw).hexdigest() == fingerprint[1], 'Operating data fingerprint mismatch')
        operating = json.loads(raw)
        require(operating['schema_version'] == 'file16-operating.1', 'Unexpected operating data schema')
        require({item['id'] for item in operating['cases']} == {'Q1', 'Q2', 'Q3', 'Q4'},
                'Operating results must cover Q1–Q4')
        counts['operating_fingerprints'] = 1

        _, raw = request('/data/lbas-operating-results.json')
        parameter_fingerprint = re.search(r"\bLBAS_DATA_SHA256\s*=\s*['\"]([0-9a-f]{64})['\"]", workflow)
        require(parameter_fingerprint is not None, 'Missing L-Bas data fingerprint')
        require(hashlib.sha256(raw).hexdigest() == parameter_fingerprint[1], 'L-Bas data fingerprint mismatch')
        require(raw == (app / 'data/lbas-operating-results.json').read_bytes(), 'L-Bas response differs from the shipped file')
        parameters = json.loads(raw)
        parameter_records = {record['id']: record for record in parameters['cases']}
        require(parameters['schema_version'] == 'lbas-operating.1', 'Unexpected L-Bas result schema')
        require(set(parameter_records) == {'BAS-LOAD', 'BAS-VOLTAGE', 'BAS-RATING'}, 'L-Bas results are incomplete')
        require(parameters['source_sha256'] == operating['source_sha256'], 'L-Bas and L-Pro use different network data')
        for record in parameter_records.values():
            require(record['reference_result']['result_kind'] == 'parameter_recalculation', 'L-Bas result kind is incorrect')
            require(record['calculation']['solver_executed_now'] is False, 'Loading a stored result must not claim a new solver execution')
            require(record['calculation']['global_optimality_claimed'] is False, 'Fixed-topology results cannot claim global optimality')
            for phase in ['before', 'after']:
                for key, size in [('vm', 905), ('va', 905), ('pg', 237), ('qg', 237), ('pf', 1000), ('pt', 1000), ('qf', 1000), ('qt', 1000)]:
                    require(len(record[phase][key]) == size and all(math.isfinite(value) for value in record[phase][key]),
                            'Incomplete L-Bas result: ' + record['id'] + ' ' + phase + '.' + key)
        require(len({record['after']['objective'] for record in parameter_records.values()}) == 3,
                'L-Bas scenarios reused a single answer')
        counts['operating_fingerprints'] += 1
        counts['parameter_adjustment_cases'] = len(parameter_records)

        latest = api('/api/archive/ACOTS', max_bytes=32_000_000)
        supplied = json.loads((app / 'data/reference_result.json').read_text(encoding='utf-8'))
        require(latest == supplied, 'Operating-results API differs from the shipped result')
        require(latest['schema_version'] == 'operating-result.2', 'Unexpected multi-period result schema')
        require(latest['origin'] == 'archive' and latest['solver_executed_now'] is False,
                'Result provenance changed')
        require(latest['comparison_available'] is False, 'An unsupported before/after comparison was created')
        require(latest['validation']['original_voltage_limits_pass'] is False,
                'Original voltage-limit status must remain unchanged')
        require([item['id'] for item in latest['scenarios']] == ['BASE', 'B0876', 'G0192'],
                'Operating scenarios are missing or incorrectly mapped')
        generators = latest['devices']['generators']
        require(len(generators) == 235, 'The supplied solution has 235 generator rows')
        require([(row['id'], row['bus']) for row in generators[232:]] ==
                [('G233', 'B314'), ('G234', 'B175'), ('G235', 'B176')],
                'Equivalent-generator mappings differ from the supplied data')
        states = 0
        for scenario in latest['scenarios']:
            require(len(scenario['periods']) == 16, 'Every scenario must contain 16 periods')
            for period in scenario['periods']:
                require(period['before'] is None, 'A pre-adjustment result was invented')
                for key, size in [('vm', 905), ('pg', 235), ('pf', 1000), ('pt', 1000)]:
                    require(len(period['after'][key]) == size, 'Incomplete result: ' + key)
                states += 1
        counts['multi_period_states'] = states
        counts['result_generators'] = len(generators)

        catalog = api('/api/benchmark')
        tasks = {item['id']: item for item in catalog['cases']}
        task_ids = list(tasks)
        require(set(task_ids) == scenario_ids, 'Model catalogue does not match the available questions')
        for task_id in task_ids:
            task = tasks[task_id]
            spec = api('/api/analyze', {'prompt': task['prompt']})
            require(spec['benchmark']['id'] == task_id, 'Analysis selected the wrong business task')
            require(spec['level'] == task['level'], 'Analysis selected the wrong modeling level')
            require(spec['data_sha256'] == operating['source_sha256'], 'Model and result use different network data')
            for condition in spec['conditions']:
                condition['confirmed'] = True
            compiled = api('/api/compile', {'spec': spec})
            report = api('/api/validate', {'spec': spec})
            require(compiled['spec_hash'] == task['compiled']['spec_hash'], task_id + ': compiled model changed')
            require(report['spec_hash'] == compiled['spec_hash'], task_id + ': validation is for a different model')
            require(report['counts']['block'] == 0, task_id + ': validation has blocking findings')
            if spec['benchmark']['kind'] == 'combination':
                require('reference_result' not in task and not compiled['reference_provenance']['answer_available'],
                        task_id + ': combination unexpectedly inherited a solved result')
            if task_id.startswith('BAS-'):
                require(compiled['spec_hash'] == parameter_records[task_id]['spec_hash'], task_id + ': result is for a different model')
                require(task['reference_result'] == parameter_records[task_id]['reference_result'], task_id + ': reference result changed')
                require(task['parameter'] == parameter_records[task_id]['parameter'], task_id + ': parameter change differs from result')
        counts['business_workflows'] = len(task_ids)
        counts['business_api_calls'] = 3 * len(task_ids)

        protected = ['/server.py', '/data/not-a-public-package.zip',
                     '/reference/File16/README.md', '/%2e%2e/package.json']
        for path in protected:
            request(path, expected=403)
        counts['protected_paths'] = len(protected)
    finally:
        if process.poll() is None:
            process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)
        reader.join(timeout=2)
        process.stdout.close()

    require(not any(NETWORK_MARKER in line for line in log), 'Runtime attempted an outbound connection')
    counts['outbound_connections'] = 0
    return {'status': 'PASS', 'version': version, **counts}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('project_root', nargs='?', type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    try:
        result = check_runtime(args.project_root.resolve())
    except Exception as error:
        print('FAIL local runtime: ' + str(error), file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False, separators=(',', ':')))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
