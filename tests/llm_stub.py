"""A tiny stand-in for LM Studio's OpenAI-compatible server (no model involved).

GET  /v1/models            -> one model
POST /v1/chat/completions  -> JSON reply, or server-sent events when "stream": true
"""

from __future__ import annotations

import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODEL = "stub-model-q4"
REPLY_PIECES = ["Hello", " from", " the", " **stub**", "."]


class StubLLMHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    requests: list[dict] = []
    disconnected = threading.Event()  # set when a client hangs up mid-stream

    def log_message(self, *args):
        pass

    def _json(self, payload, status=200):
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/v1/models":
            self._json({"data": [{"id": MODEL}]})
        else:
            self._json({"error": "not found"}, 404)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        StubLLMHandler.requests.append(body)
        if not body.get("stream"):
            self._json({"model": body["model"],
                        "choices": [{"message": {"role": "assistant", "content": "".join(REPLY_PIECES)}}]})
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(b": keep-alive comment\n\n")
        # A last message of "slow" streams 200 pieces, 50 ms apart (for disconnect tests).
        slow = body["messages"][-1]["content"] == "slow"
        pieces = [f"w{i} " for i in range(200)] if slow else REPLY_PIECES
        try:
            for piece in pieces:
                chunk = {"model": body["model"], "choices": [{"index": 0, "delta": {"content": piece}}]}
                self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
                self.wfile.flush()
                if slow:
                    time.sleep(0.05)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            StubLLMHandler.disconnected.set()
            self.close_connection = True
            return
        final = {"model": body["model"], "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}
        self.wfile.write(f"data: {json.dumps(final)}\n\ndata: [DONE]\n\n".encode())
        self.wfile.flush()
        self.close_connection = True


def start_stub() -> tuple[ThreadingHTTPServer, str]:
    StubLLMHandler.requests = []
    StubLLMHandler.disconnected = threading.Event()
    server = ThreadingHTTPServer(("127.0.0.1", 0), StubLLMHandler)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_port}/v1"


def parse_sse(text: str) -> list[tuple[str, object]]:
    """Turn a server-sent-event body into [(event, data), ...]."""
    events = []
    for block in text.replace("\r\n", "\n").split("\n\n"):
        event, data = "message", ""
        for line in block.split("\n"):
            if line.startswith("event:"):
                event = line[6:].strip()
            elif line.startswith("data:"):
                data += line[5:].strip()
        if data:
            events.append((event, json.loads(data)))
    return events
