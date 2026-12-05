"""Exercise File16's real HTTP/CLI adapter with a small local stand-in for the solver."""
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import file16_agent
import server


RUNNER = """
import argparse, json, time
from pathlib import Path
p = argparse.ArgumentParser()
p.add_argument('case')
p.add_argument('--results-dir', type=Path, required=True)
p.add_argument('--provider', choices=['qwen'], required=True)
args = p.parse_args()
folder = args.results_dir / (args.case + '.instance')
folder.mkdir()
if args.case == 'Q3':
    import subprocess, sys, os
    child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'],
                             start_new_session=(os.name == 'posix')) if os.name == 'posix' else None
    try:
        (folder / 'ready').touch()
        time.sleep(60)
    finally:
        if child:
            child.kill()
            child.wait()
        (folder / 'closed').touch()
time.sleep(0.3)
if args.case == 'Q4':
    raise SystemExit(2)
passed = {'Q1': True, 'Q2': False}.get(args.case)
summary = dict(case=args.case, submitted=True, exit_status='Submitted', api_calls=6,
               comparison={'pass': passed, 'reference_available': passed is not None, 'replay_exit': 0})
summary['pass'] = passed
(folder / 'summary.json').write_text(json.dumps(summary), encoding='utf8')
"""


class File16AgentTests(unittest.TestCase):
    def setUp(self):
        self.temp = self.enter_context(tempfile.TemporaryDirectory())
        root = Path(self.temp)
        scripts = root / "scripts"
        scripts.mkdir()
        (scripts / "run_dali905.py").write_text(RUNNER, encoding="utf8")
        self.runtime = file16_agent.Runtime(root, Path(sys.executable), root / "runs", "qwen")
        self.server = server.create_server(0, file16_factory=file16_agent.AgentRuns)
        self.addCleanup(self.server.server_close)
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.server.shutdown)
        self.base = f"http://127.0.0.1:{self.server.server_port}"
        self.client = build_opener(ProxyHandler({}))

    def enter_context(self, manager):
        result = manager.__enter__()
        self.addCleanup(manager.__exit__, None, None, None)
        return result

    def api(self, route, body=None, **headers):
        raw = json.dumps(body).encode() if body is not None else None
        request = Request(self.base + "/api/file16-agent/" + route, data=raw,
                          headers={"Content-Type": "application/json", "X-Platform-Token": self.server.token} | headers)
        try:
            response = self.client.open(request, timeout=3)
        except HTTPError as error:
            response = error
        with response:
            return response.status, json.load(response)

    def test_without_runtime(self):
        with patch.dict("os.environ", {"DALI_FILE16_HARNESS": str(Path(self.temp) / "missing")}):
            self.assertFalse(self.api("status")[1]["available"])
            self.assertEqual(self.api("runs", {"taskId": "Q1"})[0], 503)
            self.assertEqual(self.api("runs/missing")[0], 404)

    def test_accepts_only_local_authorized_known_tasks(self):
        with patch("file16_agent.configured_runtime", return_value=self.runtime):
            self.assertTrue(self.api("status")[1]["available"])
            for invalid in ({"taskId": "../Q1"}, {"taskId": ["Q1"]}, {"taskId": "Q1", "command": "extra"}):
                self.assertEqual(self.api("runs", invalid)[0], 400)
            for headers in ({"Origin": "https://example.org"}, {"X-Platform-Token": "wrong"},
                            {"Sec-Fetch-Site": "cross-site"}):
                self.assertEqual(self.api("runs", {"taskId": "Q1"}, **headers)[0], 403)
            self.assertFalse(self.runtime.runs.exists())

    def test_async_execution_and_native_verdicts(self):
        ids = set()
        with patch("file16_agent.configured_runtime", return_value=self.runtime):
            for task, verdict in (("Q1", True), ("Q2", False), ("BAS-LOAD", None), ("Q4", None)):
                status, started = self.api("runs", {"taskId": task})
                self.assertEqual((status, started["state"]), (202, "running"))
                self.assertNotIn(started["id"], ids)
                ids.add(started["id"])
                self.assertEqual(self.api("runs", {"taskId": task})[0], 409)
                deadline = time.monotonic() + 8
                while time.monotonic() < deadline:
                    status, result = self.api("runs/" + started["id"])
                    if result["state"] != "running":
                        break
                    time.sleep(0.05)
                self.assertEqual(result["taskId"], task)
                if task == "Q4":
                    self.assertEqual(result["state"], "failed")
                    self.assertNotIn("passed", result)
                else:
                    self.assertEqual(result["state"], "completed")
                    self.assertIs(result["passed"], verdict)
                    self.assertEqual(result["apiCalls"], 6)
                self.assertTrue((self.runtime.runs / ("web-" + started["id"])).is_dir())

    def test_shutdown_releases_job(self):
        with patch("file16_agent.configured_runtime", return_value=self.runtime):
            _, job = self.api("runs", {"taskId": "Q3"})
            folder = self.runtime.runs / ("web-" + job["id"]) / "Q3.instance"
            deadline = time.monotonic() + 5
            while not (folder / "ready").exists() and time.monotonic() < deadline:
                time.sleep(0.05)
            self.assertTrue((folder / "ready").exists())
            self.server.file16_agent.close()
            self.assertEqual(self.api("runs/" + job["id"])[1]["state"], "failed")
            self.assertFalse(self.server.file16_agent.worker.is_alive())
            if os.name == "posix":
                self.assertTrue((folder / "closed").exists())

    def test_posix_stop_gives_cli_time_to_close_detached_matlab(self):
        process = Mock()
        process.poll.return_value = None
        with patch("file16_agent.os.name", "posix"):
            file16_agent.stop_process(process)
        process.send_signal.assert_called_once_with(signal.SIGINT)
        process.wait.assert_called_once_with(timeout=file16_agent.STOP_GRACE)

    def test_outer_timeout_without_fabricated_verdict(self):
        with patch("file16_agent.configured_runtime", return_value=self.runtime), patch("file16_agent.RUN_TIMEOUT", 0):
            _, job = self.api("runs", {"taskId": "Q3"})
            self.server.file16_agent.worker.join(5)
            result = self.api("runs/" + job["id"])[1]
            self.assertEqual(result["state"], "failed")
            self.assertNotIn("passed", result)


if __name__ == "__main__":
    unittest.main()
