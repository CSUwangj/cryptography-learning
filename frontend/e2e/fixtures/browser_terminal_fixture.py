#!/usr/bin/env python3
"""Challenge fixture variants for terminal browser acceptance."""

from __future__ import annotations

import argparse
import json
import os
import selectors
import signal
import socket
import subprocess
import sys
import threading
from pathlib import Path
from typing import Optional

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "baseline" / "terminal"))
from ws_protocol import accept_key, encode_frame, read_frame  # noqa: E402

BANNER = b"BROWSER-CHALLENGE ready\n"
RETAINED_SAMPLE = "RETAINED-LINE-ONE\n保留行二 — café π\n".encode("utf-8")
FIXTURE_EVENT_PREFIX = "FIXTURE_EVENT "
PTY_CONSUMER_CODE = r"""
import json
import os
import sys
import termios

report_fd = int(os.environ["FIXTURE_REPORT_FD"])

def report(event):
    payload = json.dumps(event, separators=(",", ":")).encode("utf-8") + b"\n"
    os.write(report_fd, payload)

iflag, oflag, _cflag, lflag, _ispeed, _ospeed, cc = termios.tcgetattr(0)
erase = cc[termios.VERASE]
if isinstance(erase, bytes):
    erase = erase[0]
report({
    "type": "pty-settings",
    "erase": erase,
    "icanon": bool(lflag & termios.ICANON),
    "echo": bool(lflag & termios.ECHO),
    "echoe": bool(lflag & termios.ECHOE),
    "icrnl": bool(iflag & termios.ICRNL),
    "inlcr": bool(iflag & termios.INLCR),
    "igncr": bool(iflag & termios.IGNCR),
    "onlcr": bool(oflag & termios.ONLCR),
})
value = input("answer: ")
report({"type": "line-consumed", "value": value})
try:
    sys.stdin.read()
except OSError:
    pass
"""


def _read_http_headers(conn: socket.socket) -> tuple[str, dict[str, str], bytes]:
    buf = b""
    while b"\r\n\r\n" not in buf:
        chunk = conn.recv(1024)
        if not chunk:
            raise ConnectionError("client closed during handshake")
        buf += chunk
        if len(buf) > 65536:
            raise ConnectionError("handshake too large")
    head, _, rest = buf.partition(b"\r\n\r\n")
    text = head.decode("iso-8859-1")
    lines = text.split("\r\n")
    request_line = lines[0]
    headers: dict[str, str] = {}
    for line in lines[1:]:
        if ":" in line:
            name, value = line.split(":", 1)
            headers[name.strip().lower()] = value.strip()
    return request_line, headers, rest


def _send_frame(conn: socket.socket, payload: bytes, opcode: int = 0x1) -> None:
    conn.sendall(encode_frame(payload, opcode=opcode, mask_payload=False))


def _read_frame(conn: socket.socket, pending: bytearray) -> tuple[int, bytes]:
    def exact(n: int) -> bytes:
        while len(pending) < n:
            chunk = conn.recv(4096)
            if not chunk:
                raise ConnectionError("closed while reading frame")
            pending.extend(chunk)
        out = bytes(pending[:n])
        del pending[:n]
        return out

    return read_frame(exact)


def _accept_websocket(conn: socket.socket) -> Optional[bytearray]:
    _request_line, headers, rest = _read_http_headers(conn)
    pending = bytearray(rest)
    if "upgrade" not in headers.get("connection", "").lower():
        conn.sendall(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n")
        return None
    if headers.get("upgrade", "").lower() != "websocket":
        conn.sendall(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n")
        return None
    sec_key = headers.get("sec-websocket-key")
    if not sec_key:
        conn.sendall(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n")
        return None
    accept = accept_key(sec_key)
    conn.sendall(
        (
            "HTTP/1.1 101 Switching Protocols\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Accept: {accept}\r\n"
            "\r\n"
        ).encode("ascii")
    )
    return pending


def _emit_fixture_event(event: dict[str, object]) -> None:
    print(f"{FIXTURE_EVENT_PREFIX}{json.dumps(event, separators=(',', ':'))}", flush=True)


def _serve_client(
    conn: socket.socket,
    echo: bool,
    bracketed_paste: bool,
    disconnect_on_input: bool,
    retained_sample: bool,
    burst_lines: int = 0,
    burst_delay_ms: int = 0,
) -> None:
    pending = bytearray()
    try:
        accepted = _accept_websocket(conn)
        if accepted is None:
            return
        pending.extend(accepted)
        _send_frame(conn, BANNER)
        if bracketed_paste:
            # Enable bracketed paste mode the way a Challenge PTY would.
            _send_frame(conn, b"\x1b[?2004h")
        if retained_sample:
            _send_frame(conn, RETAINED_SAMPLE)
        if burst_lines:
            def send_burst() -> None:
                try:
                    _send_frame(conn, ("BURST-LINE\n" * burst_lines).encode("utf-8"))
                except OSError:
                    pass

            timer = threading.Timer(max(burst_delay_ms, 0) / 1000, send_burst)
            timer.daemon = True
            timer.start()
        while True:
            opcode, payload = _read_frame(conn, pending)
            if opcode == 0x8:
                _send_frame(conn, payload, opcode=0x8)
                break
            if opcode in (0x1, 0x2):
                if echo:
                    _send_frame(conn, payload, opcode=opcode)
                if disconnect_on_input:
                    break
            elif opcode == 0x9:
                _send_frame(conn, payload, opcode=0xA)
    except (ConnectionError, OSError):
        pass
    finally:
        try:
            conn.close()
        except OSError:
            pass


def _read_pending_frame(pending: bytearray) -> Optional[tuple[int, bytes]]:
    if len(pending) < 2:
        return None
    opcode = pending[0] & 0x0F
    masked = bool(pending[1] & 0x80)
    length = pending[1] & 0x7F
    offset = 2
    if length == 126:
        if len(pending) < offset + 2:
            return None
        length = int.from_bytes(pending[offset:offset + 2], "big")
        offset += 2
    elif length == 127:
        if len(pending) < offset + 8:
            return None
        length = int.from_bytes(pending[offset:offset + 8], "big")
        offset += 8
    mask = b""
    if masked:
        if len(pending) < offset + 4:
            return None
        mask = bytes(pending[offset:offset + 4])
        offset += 4
    if len(pending) < offset + length:
        return None
    payload = bytes(pending[offset:offset + length])
    del pending[:offset + length]
    if mask:
        payload = bytes(byte ^ mask[index % 4] for index, byte in enumerate(payload))
    return opcode, payload


def _write_all(fd: int, data: bytes) -> None:
    view = memoryview(data)
    while view:
        written = os.write(fd, view)
        view = view[written:]


def _stop_process(child: subprocess.Popen[bytes]) -> None:
    if child.poll() is not None:
        return
    child.terminate()
    try:
        child.wait(timeout=1)
    except subprocess.TimeoutExpired:
        child.kill()
        try:
            child.wait(timeout=1)
        except subprocess.TimeoutExpired:
            pass


def _serve_pty_client(conn: socket.socket, stop: threading.Event) -> None:
    import pty

    selector = selectors.DefaultSelector()
    pending = bytearray()
    report_buffer = bytearray()
    master_fd: Optional[int] = None
    report_fd: Optional[int] = None
    child: Optional[subprocess.Popen[bytes]] = None
    pty_open = False

    try:
        accepted = _accept_websocket(conn)
        if accepted is None:
            return
        pending.extend(accepted)
        _send_frame(conn, BANNER)

        master_fd, slave_fd = pty.openpty()
        report_fd, report_write_fd = os.pipe()
        env = os.environ.copy()
        env["FIXTURE_REPORT_FD"] = str(report_write_fd)
        try:
            child = subprocess.Popen(
                [sys.executable, "-c", PTY_CONSUMER_CODE],
                stdin=slave_fd,
                stdout=slave_fd,
                stderr=slave_fd,
                pass_fds=(report_write_fd,),
                env=env,
                close_fds=True,
            )
        finally:
            os.close(slave_fd)
            os.close(report_write_fd)

        selector.register(conn, selectors.EVENT_READ, "ws")
        selector.register(master_fd, selectors.EVENT_READ, "pty")
        selector.register(report_fd, selectors.EVENT_READ, "report")
        pty_open = True

        while not stop.is_set():
            for key, _ in selector.select(timeout=0.1):
                if key.data == "report":
                    chunk = os.read(report_fd, 4096)
                    if not chunk:
                        selector.unregister(report_fd)
                        continue
                    report_buffer.extend(chunk)
                    while b"\n" in report_buffer:
                        raw_line, _, _rest = report_buffer.partition(b"\n")
                        del report_buffer[:len(raw_line) + 1]
                        _emit_fixture_event(json.loads(raw_line.decode("utf-8")))
                elif key.data == "pty":
                    try:
                        output = os.read(master_fd, 4096)
                    except OSError:
                        output = b""
                    if not output:
                        selector.unregister(master_fd)
                        pty_open = False
                        continue
                    _send_frame(conn, output, opcode=0x2)
                else:
                    chunk = conn.recv(4096)
                    if not chunk:
                        return
                    pending.extend(chunk)
                    while True:
                        frame = _read_pending_frame(pending)
                        if frame is None:
                            break
                        opcode, payload = frame
                        if opcode == 0x8:
                            _send_frame(conn, payload, opcode=0x8)
                            return
                        if opcode in (0x1, 0x2):
                            if pty_open:
                                try:
                                    _write_all(master_fd, payload)
                                except OSError:
                                    pty_open = False
                        elif opcode == 0x9:
                            _send_frame(conn, payload, opcode=0xA)
    except (ConnectionError, OSError):
        pass
    finally:
        selector.close()
        if master_fd is not None:
            try:
                os.close(master_fd)
            except OSError:
                pass
        if child is not None:
            _stop_process(child)
        if report_fd is not None:
            try:
                os.close(report_fd)
            except OSError:
                pass
        try:
            conn.close()
        except OSError:
            pass


class BrowserTerminalFixture:
    def __init__(
        self,
        host: str = "127.0.0.1",
        port: int = 0,
        echo: bool = True,
        bracketed_paste: bool = False,
        disconnect_on_input: bool = False,
        retained_sample: bool = False,
        pty_input: bool = False,
        burst_lines: int = 0,
        burst_delay_ms: int = 0,
    ):
        self.host = host
        self.port = port
        self.echo = echo
        self.bracketed_paste = bracketed_paste
        self.disconnect_on_input = disconnect_on_input
        self.retained_sample = retained_sample
        self.pty_input = pty_input
        self.burst_lines = burst_lines
        self.burst_delay_ms = burst_delay_ms
        self._sock: Optional[socket.socket] = None
        self._thread: Optional[threading.Thread] = None
        self._stop = threading.Event()
        self._pty_client: Optional[threading.Thread] = None

    def start(self) -> "BrowserTerminalFixture":
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((self.host, self.port))
        sock.listen(16)
        sock.settimeout(0.5)
        self._sock = sock
        self.port = sock.getsockname()[1]
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()
        return self

    def _loop(self) -> None:
        assert self._sock is not None
        while not self._stop.is_set():
            try:
                conn, _addr = self._sock.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            if self.pty_input:
                thread = threading.Thread(
                    target=_serve_pty_client,
                    args=(conn, self._stop),
                    daemon=True,
                )
                self._pty_client = thread
                thread.start()
            else:
                threading.Thread(
                    target=_serve_client,
                    args=(
                        conn,
                        self.echo,
                        self.bracketed_paste,
                        self.disconnect_on_input,
                        self.retained_sample,
                        self.burst_lines,
                        self.burst_delay_ms,
                    ),
                    daemon=True,
                ).start()

    def stop(self) -> None:
        self._stop.set()
        if self._sock is not None:
            try:
                self._sock.close()
            except OSError:
                pass
            self._sock = None
        if self._thread is not None:
            self._thread.join(timeout=2)
            self._thread = None
        if self.pty_input and self._pty_client is not None:
            self._pty_client.join(timeout=2)


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--no-echo", action="store_true")
    parser.add_argument("--bracketed-paste", action="store_true")
    parser.add_argument("--disconnect-on-input", action="store_true")
    parser.add_argument("--retained-sample", action="store_true")
    parser.add_argument("--pty-input", action="store_true")
    parser.add_argument("--burst-lines", type=int, default=0)
    parser.add_argument("--burst-delay-ms", type=int, default=0)
    args = parser.parse_args(argv)
    fixture = BrowserTerminalFixture(
        host=args.host,
        port=args.port,
        echo=not args.no_echo,
        bracketed_paste=args.bracketed_paste,
        disconnect_on_input=args.disconnect_on_input,
        retained_sample=args.retained_sample,
        pty_input=args.pty_input,
        burst_lines=args.burst_lines,
        burst_delay_ms=args.burst_delay_ms,
    ).start()
    print(f"listening on ws://{fixture.host}:{fixture.port}", flush=True)

    def interrupt(_signum: int, _frame: object) -> None:
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupt)
    try:
        if sys.stdin.isatty():
            selector = selectors.DefaultSelector()
            selector.register(sys.stdin, selectors.EVENT_READ)
            while True:
                events = selector.select(timeout=1.0)
                if events:
                    line = sys.stdin.readline()
                    if not line:
                        break
        else:
            while True:
                threading.Event().wait(3600)
    except KeyboardInterrupt:
        pass
    finally:
        fixture.stop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
