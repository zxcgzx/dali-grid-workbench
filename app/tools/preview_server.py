"""Run the existing loopback-only application for the managed preview daemon.

This launcher accepts the dev-command host/port flags used by sites-preview.
It deliberately keeps server.Handler's Host, Origin, token and API checks.
The preview relay must be available and preserve the loopback authority;
this launcher does not substitute a public tunnel or trust forwarded headers.
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import server  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1", choices=["127.0.0.1", "localhost"])
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "4173")))
    parser.add_argument("--strictPort", action="store_true")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("port must be between 1 and 65535")
    application = server.create_server(args.port, allow_private=False)
    print(f"Operation Mode Platform A preview http://127.0.0.1:{application.server_port}", flush=True)
    try:
        application.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        application.server_close()


if __name__ == "__main__":
    main()
