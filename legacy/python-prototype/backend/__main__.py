"""Launch The Fortress:  python -m backend [--open] [--port N]"""

from __future__ import annotations

import argparse
import threading
import webbrowser

import uvicorn

from .config import load_config


def main() -> None:
    cfg = load_config()
    parser = argparse.ArgumentParser(description="Run The Fortress locally.")
    parser.add_argument("--host", default=cfg.host)
    parser.add_argument("--port", type=int, default=cfg.port)
    parser.add_argument("--open", action="store_true", help="open the interface in your browser")
    parser.add_argument("--reload", action="store_true", help="auto-reload on code changes (development)")
    args = parser.parse_args()

    url = f"http://{args.host}:{args.port}"
    print(f"\n  The Fortress is starting at {url}\n  Press Ctrl+C to stop.\n")
    if args.open:
        threading.Timer(1.5, lambda: webbrowser.open(url)).start()

    uvicorn.run("backend.main:create_app", factory=True, host=args.host, port=args.port,
                reload=args.reload, log_level="info")


if __name__ == "__main__":
    main()
