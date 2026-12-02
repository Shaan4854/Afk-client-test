#!/usr/bin/env python3
"""Minimal SOCKS5 CONNECT relay for the F1 proxy parity test.

Usage: socks5-stub.py <listen-port> <connect-log-file>

Supports only the no-authentication method and CONNECT with IPv4, IPv6 or
domain targets - all a Minecraft client needs. Every CONNECT target is
appended to the log file as `CONNECT host:port`, which the test uses to prove
the bots' traffic really went through the proxy. Localhost CI use only.
"""
import select
import socket
import struct
import sys
import threading

LOG = sys.argv[2]


def log(line):
    with open(LOG, "a") as f:
        f.write(line + "\n")


def recv_exact(conn, n):
    buf = b""
    while len(buf) < n:
        chunk = conn.recv(n - len(buf))
        if not chunk:
            raise ConnectionError("eof")
        buf += chunk
    return buf


def fail_reply(conn, code):
    conn.sendall(bytes([5, code, 0, 1]) + b"\x00" * 6)


def relay(a, b):
    try:
        while True:
            r, _, _ = select.select([a, b], [], [], 60)
            if not r:
                return
            for s in r:
                try:
                    data = s.recv(65536)
                except OSError:
                    return
                if not data:
                    return
                (b if s is a else a).sendall(data)
    except OSError:
        pass


def handle(conn):
    try:
        ver, nmethods = recv_exact(conn, 2)
        if ver != 5:
            return
        recv_exact(conn, nmethods)  # offered methods, we ignore and pick no-auth
        conn.sendall(b"\x05\x00")
        ver, cmd, _rsv, atyp = recv_exact(conn, 4)
        if cmd != 1:  # CONNECT only
            fail_reply(conn, 7)
            return
        if atyp == 1:
            addr = socket.inet_ntoa(recv_exact(conn, 4))
        elif atyp == 3:
            ln = recv_exact(conn, 1)[0]
            addr = recv_exact(conn, ln).decode()
        elif atyp == 4:
            addr = socket.inet_ntop(socket.AF_INET6, recv_exact(conn, 16))
        else:
            fail_reply(conn, 8)
            return
        port = struct.unpack(">H", recv_exact(conn, 2))[0]
        log(f"CONNECT {addr}:{port}")
        try:
            upstream = socket.create_connection((addr, port), timeout=10)
        except OSError:
            fail_reply(conn, 5)
            return
        conn.sendall(b"\x05\x00\x00\x01\x00\x00\x00\x00\x00\x00")
        relay(conn, upstream)
        upstream.close()
    except (ConnectionError, OSError):
        pass
    finally:
        conn.close()


def main():
    port = int(sys.argv[1])
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", port))
    srv.listen(64)
    log(f"LISTEN 127.0.0.1:{port}")
    while True:
        conn, _ = srv.accept()
        threading.Thread(target=handle, args=(conn,), daemon=True).start()


if __name__ == "__main__":
    main()
