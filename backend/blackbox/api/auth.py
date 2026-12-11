from __future__ import annotations

from contextlib import closing, contextmanager
import hashlib
import os
import sqlite3
import stat
import secrets
import time

from starlette.responses import JSONResponse


class TrustedBrowsers:
    """Only hashes persist. A pairing ticket is consumed in the same transaction as issuance."""
    def __init__(self, data_dir):
        self.path = data_dir / 'browser-auth.sqlite3'
        fd = os.open(self.path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        try:
            info = os.fstat(fd)
            if info.st_uid != os.getuid() or info.st_mode & 0o077 or not stat.S_ISREG(info.st_mode):
                raise ValueError("Expected a private, user-owned browser trust database")
        finally:
            os.close(fd)
        with self.connection() as db:
            db.execute('CREATE TABLE IF NOT EXISTS tickets (digest TEXT PRIMARY KEY, expires REAL NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS browsers (digest TEXT PRIMARY KEY)')

    @contextmanager
    def connection(self):
        with closing(sqlite3.connect(self.path)) as db, db:
            yield db

    @staticmethod
    def digest(value):
        return hashlib.sha256(value.encode()).hexdigest()

    def ticket(self):
        token = secrets.token_urlsafe(32)
        with self.connection() as db:
            db.execute('DELETE FROM tickets WHERE expires <= ?', (time.time(),))
            db.execute('INSERT INTO tickets VALUES (?,?)', (self.digest(token), time.time()+120))
        return token

    def exchange(self, token):
        with self.connection() as db:
            if db.execute('DELETE FROM tickets WHERE digest=? AND expires>?', (self.digest(token), time.time())).rowcount != 1:
                return None
            bearer = secrets.token_urlsafe(48)
            db.execute('INSERT INTO browsers VALUES (?)', (self.digest(bearer),))
            return bearer

    def accepts(self, authorization):
        prefix = 'Bearer '
        if not authorization.startswith(prefix):
            return False
        with self.connection() as db:
            return db.execute('SELECT 1 FROM browsers WHERE digest=?', (self.digest(authorization[len(prefix):]),)).fetchone() is not None

    def revoke_all(self):
        with self.connection() as db:
            db.execute('DELETE FROM tickets')
            db.execute('DELETE FROM browsers')


class Auth(TrustedBrowsers):
    def __init__(self, data_dir):
        super().__init__(data_dir)
        self.pairing = self.ticket()


def error_response(code, message, status=400):
    return JSONResponse({"error": {"code": code, "message": message, "details": {}}}, status_code=status)


class SecurityMiddleware:
    def __init__(self, app, auth, port):
        self.app, self.auth, self.port = app, auth, port

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = {k.decode().lower(): v.decode() for k, v in scope["headers"]}
        origin = f"http://127.0.0.1:{self.port}"
        valid_hosts = {f"127.0.0.1:{self.port}"}
        path = scope["path"]
        response = None
        if headers.get("host") not in valid_hosts:
            response = error_response("HOST_DENIED", "Use the numeric 127.0.0.1 loopback URL", 403)
        elif path.startswith("/api/") and path != "/api/health":
            if (headers.get("origin") is not None and headers.get("origin") != origin) or headers.get("origin", headers.get("x-blackbox-origin")) != origin:
                response = error_response("ORIGIN_DENIED", "Missing or invalid same-origin header", 403)
            elif path != "/api/pair" and not self.auth.accepts(headers.get("authorization", "")):
                response = error_response("AUTH_REQUIRED", "Pair this tab with the short-lived link from BlackBox", 401)
        try:
            size = int(headers.get("content-length", "0"))
        except ValueError:
            size = 100_000_000
        if size > 34 * 1024 * 1024:
            response = error_response("BODY_TOO_LARGE", "Maximum request size is 34 MiB", 413)
        async def secure_send(message):
            if message["type"] == "http.response.start":
                message["headers"] += [(b"content-security-policy", b"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"), (b"x-content-type-options", b"nosniff"), (b"referrer-policy", b"no-referrer"), (b"cache-control", b"no-store"), (b"x-frame-options", b"DENY")]
            await send(message)
        received = 0
        async def limited_receive():
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > 34 * 1024 * 1024:
                from starlette.exceptions import HTTPException
                raise HTTPException(413, "Maximum request size is 34 MiB")
            return message
        if response:
            return await response(scope, receive, secure_send)
        await self.app(scope, limited_receive, secure_send)
