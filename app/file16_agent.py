"""Local HTTP service adapter for the uploaded File16 mini-SWE-agent harness."""
from __future__ import annotations

import json
import os
import secrets
import shutil
import signal
import subprocess
import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path


TASKS = frozenset(("Q1", "Q2", "Q3", "Q4", "BAS-LOAD", "BAS-VOLTAGE", "BAS-RATING"))
APP = Path(__file__).resolve().parent
RUN_TIMEOUT = 3000  # Includes original preflight, 1500s Agent budget, replay and comparison.
STOP_GRACE = 15  # The original warm worker can spend six seconds waiting for MATLAB to exit.


class AgentError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


@dataclass(frozen=True)
class Runtime:
    harness: Path
    python: Path
    runs: Path
    provider: str
    paths: dict[str, str] = field(default_factory=dict)


CONFIG_KEYS = ("DALI_FILE16_HARNESS", "DALI_FILE16_PYTHON", "DALI_FILE16_PROVIDER",
               "DALI_FILE16_ACTIVATION_HOME", "DALI_FILE16_MATLAB_ROOT", "MATPOWER_HOME",
               "COPT_HOME", "COPT_LICENSE_DIR", "COPT_MATLAB_LIB")


def runtime_settings(private_root: Path) -> dict[str, str]:
    path = private_root / "linux-paths.json"
    try:
        settings = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        settings = {}
    except (OSError, ValueError):
        raise AgentError(503, "无法读取 file16-runtime/linux-paths.json 的 JSON 配置。")
    if not isinstance(settings, dict) or any(
        key not in CONFIG_KEYS or not isinstance(value, str) or not value.strip() or "\x00" in value
        for key, value in settings.items()
    ):
        raise AgentError(503, "file16-runtime/linux-paths.json 包含无效的运行路径或模型服务选项。")
    resolved = {}
    for key, value in settings.items():
        resolved[key] = (value if key == "DALI_FILE16_PROVIDER" else
                         str(private_root / Path(value).expanduser()))
    return resolved | {key: os.environ[key] for key in CONFIG_KEYS if os.environ.get(key)}


def python_issues(python: Path, settings: Path, provider: str) -> list[str]:
    if not python.is_file() or not os.access(python, os.X_OK):
        return ["Agent 的 Linux Python 环境（DALI_FILE16_PYTHON）"]
    # Check the selected interpreter's packages and use the CLI's dotenv parser.
    # The probe emits names of missing fields and packages only.
    probe = """
from importlib.util import find_spec
import json, sys
issues = []
if sys.version_info < (3, 10):
    issues.append('Python 3.10 或更高版本')
modules = ('minisweagent', 'typer', 'yaml', 'dotenv', 'pydantic', 'litellm', 'openai')
missing = [name for name in modules if find_spec(name) is None]
if missing:
    issues.append('Agent Python 依赖（' + '、'.join(missing) + '）')
if 'dotenv' not in missing and sys.argv[2] in ('qwen', 'deepseek'):
    from dotenv import dotenv_values
    values = dotenv_values(sys.argv[1])
    required = ['API_KEY', 'BASE_URL']
    if sys.argv[2] == 'qwen':
        required.append('MODEL')
    for suffix in required:
        name = sys.argv[2].upper() + '_' + suffix
        if not values.get(name):
            issues.append('.env 中的 ' + name)
print(json.dumps(issues))
"""
    try:
        result = subprocess.run([str(python), "-c", probe, str(settings), provider],
                                capture_output=True, check=True, timeout=4)
        return json.loads(result.stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        return ["可读取模型配置的 Agent Python 环境"]


def configured_runtime() -> Runtime:
    if not sys.platform.startswith("linux"):
        raise AgentError(503, "当前服务正在 Windows 上运行。请通过「启动平台.bat」使用 WSL 的 Linux 求解环境启动 Agent。")
    private_root = APP.parent.parent / "file16-runtime"
    conf = runtime_settings(private_root)
    harness = Path(conf.get("DALI_FILE16_HARNESS", private_root / "mini-swe-agent-网站")).expanduser().resolve()
    candidates = (Path.home() / ".local/share/dali-file16/venv/bin/python", harness / ".venv/bin/python")
    default_python = next((p for p in candidates if p.is_file()), candidates[0])
    python = Path(conf.get("DALI_FILE16_PYTHON", default_python)).expanduser().absolute()
    benchmark = harness.parent / "Dali905_File16_Benchmark"
    runs = (benchmark / "runs").resolve()
    if any(p.resolve().is_relative_to(APP) for p in (harness, benchmark, runs)):
        raise AgentError(503, "请将 Agent 工程和运行记录置于网站 app 目录之外。")
    issues = []
    if not all((harness / script).is_file() for script in
               ("scripts/run_dali905.py", "scripts/run_proopf_l3.py", "skills/power-system-modeling/SKILL.md",
                "config/qwen3.8-27b-api.yaml")):
        issues.append("完整的 File16 Agent 工程（DALI_FILE16_HARNESS）")
    if not (benchmark / "tasks/clarifications.json").is_file() or not (benchmark / "starter/.git").exists():
        issues.append("Dali905_File16_Benchmark 题库和 starter Git 仓库")
    if not shutil.which("git"):
        issues.append("Git")
    try:
        subprocess.run(["bwrap", "--unshare-all", "--die-with-parent", "--ro-bind", "/", "/", "--", "/bin/true"],
                       check=True, timeout=2, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        issues.append("可创建隔离环境的 Bubblewrap（bwrap）")

    provider = conf.get("DALI_FILE16_PROVIDER", "qwen")
    if provider not in ("qwen", "deepseek"):
        issues.append("有效的 DALI_FILE16_PROVIDER（qwen 或 deepseek）")
    settings = harness.parent / ".env"
    if not settings.is_file():
        issues.append("私有模型配置 .env")
    issues.extend(python_issues(python, settings, provider if settings.is_file() else ""))

    activation = Path(conf.get("DALI_FILE16_ACTIVATION_HOME", Path.home())).expanduser().absolute()
    matlab = Path(conf.get("DALI_FILE16_MATLAB_ROOT", activation / "MATLAB/R2025b")).expanduser().absolute()
    packaged_matpower = private_root / "matpower8.1"
    default_matpower = packaged_matpower if packaged_matpower.is_dir() else activation / "matpower8.1"
    matpower = Path(conf.get("MATPOWER_HOME", default_matpower)).expanduser().absolute()
    copt = Path(conf.get("COPT_HOME", Path.home() / "copt80")).expanduser().absolute()
    license_dir = Path(conf.get("COPT_LICENSE_DIR", Path.home() / "copt")).expanduser().absolute()
    mex = Path(conf.get("COPT_MATLAB_LIB", harness / ".venv/dali905-copt-matlab")).expanduser().absolute()
    if not (matlab / "bin/matlab").is_file() or not os.access(matlab / "bin/matlab", os.X_OK):
        issues.append("Linux MATLAB（DALI_FILE16_MATLAB_ROOT）")
    if not all((activation / folder).is_dir() for folder in (".MathWorks", ".matlab/credentials")):
        issues.append("MATLAB 激活用户目录（DALI_FILE16_ACTIVATION_HOME）")
    if not all(any((directory / name).is_file() for directory in (matpower, matpower / "lib"))
               for name in ("mpver.m", "runopf.m", "toggle_softlims.m")):
        issues.append("含 softlims 的 MATPOWER（MATPOWER_HOME）")
    if not (copt / "lib/libcopt.so").is_file():
        issues.append("Linux COPT 动态库（COPT_HOME）")
    if not all((license_dir / name).is_file() for name in ("license.dat", "license.key")):
        issues.append("COPT 许可证文件（COPT_LICENSE_DIR）")
    if not all((mex / (name + ".mexa64")).is_file() for name in ("copt_solve", "copt_read", "copt_write")):
        issues.append("COPT 的 Linux MATLAB 接口（COPT_MATLAB_LIB）")
    if issues:
        raise AgentError(503, "File16 运行环境仍需配置：" + "、".join(issues) + "。")
    paths = {"DALI_FILE16_ACTIVATION_HOME": str(activation), "DALI_FILE16_MATLAB_ROOT": str(matlab),
             "MATPOWER_HOME": str(matpower), "COPT_HOME": str(copt), "COPT_LICENSE_DIR": str(license_dir),
             "COPT_MATLAB_LIB": str(mex)}
    return Runtime(harness, python, runs, provider, paths)


def read_verdict(run_folder: Path, task: str) -> dict:
    summaries = list(run_folder.glob(f"{task}.*/summary.json"))
    if len(summaries) != 1:
        raise ValueError
    path = summaries[0]
    if path.is_symlink() or path.parent.is_symlink():
        raise ValueError
    with path.open("rb") as source:
        raw = source.read(65_537)
    if len(raw) > 65_536:
        raise ValueError
    data = json.loads(raw)
    if not isinstance(data, dict) or data.get("case") != task:
        raise ValueError
    passed, submitted, status = data["pass"], data["submitted"], data["exit_status"]
    calls = data["api_calls"]
    if type(submitted) is not bool or type(calls) is not int or calls < 0 or not isinstance(status, str):
        raise ValueError
    if submitted != (status == "Submitted") or (passed is not None and type(passed) is not bool):
        raise ValueError
    comparison = data["comparison"]
    if not isinstance(comparison, dict) or "pass" not in comparison:
        raise ValueError
    if (submitted and passed is not comparison["pass"]) or (not submitted and passed is not False):
        raise ValueError
    if passed is None:
        if comparison.get("reference_available") is not False or comparison.get("replay_exit") != 0:
            raise ValueError
        message = "提交已回放，报告格式通过检查。此题缺少冻结参考，尚无判分结论。"
    elif passed:
        message = "提交已回放，并通过原评测器的基准比对。"
    elif submitted:
        message = "Agent 已提交，未通过原评测器的回放或比对。"
    else:
        message = "Agent 未完成提交，本次评测未通过。"
    return {"state": "completed", "passed": passed, "message": message,
            "exitStatus": status[:80], "apiCalls": calls}


def stop_process(process: subprocess.Popen) -> None:
    if process.poll() is not None:
        return
    if os.name == "posix":
        try:
            # Let the harness close its separately sessioned Bubblewrap/MATLAB worker
            # and remove its private activation profile in its own finally block.
            process.send_signal(signal.SIGINT)
            process.wait(timeout=STOP_GRACE)
            return
        except subprocess.TimeoutExpired:
            # Original Bubblewrap workers also use --die-with-parent.
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        except ProcessLookupError:
            pass
    else:
        process.kill()
    process.wait()


class AgentRuns:
    def __init__(self):
        self.lock = threading.Lock()
        self.stopping = threading.Event()
        self.jobs = {}
        self.worker = None

    def status(self):
        try:
            configured_runtime()
        except AgentError as error:
            return {"available": False, "message": str(error)}
        return {"available": True, "message": "已找到 Agent、模型配置和求解环境。运行时将实际校验 MATLAB 与 COPT 授权，并调用模型作答。"}

    def start(self, body):
        task = body.get("taskId")
        if set(body) != {"taskId"} or not isinstance(task, str) or task not in TASKS:
            raise AgentError(400, "请选择 File16 题库中的有效题号。")
        runtime = configured_runtime()
        with self.lock:
            if self.stopping.is_set():
                raise AgentError(503, "本地服务正在关闭。")
            if self.worker is not None and self.worker.is_alive():
                raise AgentError(409, "已有一题正在运行，请在完成后提交。")
            job_id = secrets.token_hex(16)
            job = {"id": job_id, "taskId": task, "state": "running", "message": "正在调用原始 Agent，等待作答与回放。"}
            self.jobs[job_id] = job
            if len(self.jobs) > 128:
                del self.jobs[next(iter(self.jobs))]
            self.worker = threading.Thread(target=self._execute, args=(job_id, task, runtime), daemon=True)
            self.worker.start()
            return dict(job)

    def get(self, job_id):
        with self.lock:
            if job_id not in self.jobs:
                raise AgentError(404, "未找到本次 Agent 运行。")
            return dict(self.jobs[job_id])

    def close(self):
        with self.lock:
            self.stopping.set()
            worker = self.worker
        if worker:
            worker.join(timeout=STOP_GRACE + 5)

    def _execute(self, job_id, task, runtime):
        folder = runtime.runs / ("web-" + job_id)
        update = {"state": "failed", "message": "Agent 未生成可核验的本次运行报告，请检查运行端环境与记录。"}
        try:
            folder.mkdir(mode=0o700, parents=True, exist_ok=False)
            command = [str(runtime.python), str(runtime.harness / "scripts/run_dali905.py"),
                       task, "--provider", runtime.provider, "--results-dir", str(folder)]
            process = subprocess.Popen(command, cwd=runtime.harness, env=os.environ | runtime.paths, stdin=subprocess.DEVNULL,
                                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                       start_new_session=os.name == "posix")
            try:
                deadline = time.monotonic() + RUN_TIMEOUT
                while process.poll() is None:
                    if self.stopping.wait(0.25) or time.monotonic() >= deadline:
                        raise TimeoutError
                if process.returncode == 0:
                    update = read_verdict(folder, task)
                else:
                    update["message"] = f"Agent 运行进程退出（代码 {process.returncode}）。请检查模型配置、求解器环境及运行记录。"
            finally:
                stop_process(process)
        except TimeoutError:
            update["message"] = "运行已因服务关闭或执行超时而终止。"
        except (OSError, ValueError, KeyError, TypeError):
            pass
        finally:
            with self.lock:
                self.jobs[job_id].update(update)
