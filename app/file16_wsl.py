"""Forward the File16 service to Ubuntu on Windows over a private stdio pipe."""
import json
import os
from pathlib import Path
from queue import Empty, Queue
import subprocess
import sys
import threading

from file16_agent import AgentError, AgentRuns, STOP_GRACE


def serve_pipe():
    runs = AgentRuns()
    actions = {"status": runs.status, "start": runs.start, "get": runs.get}
    try:
        for line in sys.stdin.buffer:
            try:
                name, args = json.loads(line)
                result = {"data": actions[name](*args)}
            except AgentError as error:
                result = {"error": str(error), "status": error.status}
            except Exception:
                result = {"error": "Ubuntu 中的 Agent 服务处理请求失败。", "status": 503}
            print(json.dumps(result, ensure_ascii=True), flush=True)
    finally:
        runs.close()


def read_responses(stream, responses):
    try:
        with stream:
            for line in stream:
                responses.put(line)
    finally:
        responses.put(None)


class WslAgentRuns:
    def __init__(self):
        self.lock = threading.Lock()
        self.process = None
        self.closed = False

    def _open(self):
        distro = os.environ.get("DALI_FILE16_WSL_DISTRO", "Ubuntu")
        command = ["wsl.exe", "--distribution", distro, "--cd", str(Path(__file__).resolve().parent),
                   "--exec", "python3", "-B", "-u", "file16_wsl.py"]
        self.process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.DEVNULL)
        self.responses = Queue()
        threading.Thread(target=read_responses, args=(self.process.stdout, self.responses), daemon=True).start()

    def _request(self, name, *args):
        with self.lock:
            if self.closed:
                raise AgentError(503, "网站服务正在关闭。")
            try:
                if self.process is None:
                    self._open()
                self.process.stdin.write(json.dumps([name, args]).encode("ascii") + b"\n")
                self.process.stdin.flush()
                reply = self.responses.get(timeout=25)
                if reply is None:
                    raise EOFError
                result = json.loads(reply)
                if "error" in result:
                    raise AgentError(result["status"], result["error"])
                return result["data"]
            except (OSError, EOFError, ValueError, KeyError, Empty):
                self._disconnect()
                raise AgentError(503, "未能连接本机 WSL 评测进程，请检查 Ubuntu 和 python3 是否可以启动。") from None

    def _disconnect(self):
        process, self.process = self.process, None
        if process is None:
            return
        try:
            process.stdin.close()  # EOF lets the Linux service close its running solver.
        except OSError:
            pass
        try:
            process.wait(timeout=STOP_GRACE + 6)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()

    def status(self):
        try:
            return self._request("status")
        except AgentError as error:
            return {"available": False, "message": str(error)}

    def start(self, body):
        return self._request("start", body)

    def get(self, job_id):
        return self._request("get", job_id)

    def close(self):
        with self.lock:
            self.closed = True
            self._disconnect()


if __name__ == "__main__":
    serve_pipe()
