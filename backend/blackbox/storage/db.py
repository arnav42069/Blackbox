from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from pathlib import Path


def uid() -> str:
    return uuid.uuid4().hex


def now() -> float:
    return time.time()


class Database:
    """One serialized connection. Transactions never span an await or external IO."""

    def __init__(self, path: Path, recover: bool = True):
        self.path = path
        self.lock = threading.RLock()
        self.conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        path.chmod(0o600)
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript("""
        PRAGMA foreign_keys=ON;
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY, title TEXT, model TEXT, created_at REAL, updated_at REAL,
            scope_json TEXT, status TEXT DEFAULT 'idle');
        CREATE TABLE IF NOT EXISTS messages (
            id TEXT PRIMARY KEY, session_id TEXT REFERENCES sessions ON DELETE CASCADE,
            role TEXT, content TEXT, created_at REAL, attachment_ids_json TEXT, metadata_json TEXT);
        CREATE INDEX IF NOT EXISTS messages_session_created ON messages(session_id, created_at);
        CREATE TABLE IF NOT EXISTS attachments (
            id TEXT PRIMARY KEY, session_id TEXT REFERENCES sessions ON DELETE CASCADE,
            path TEXT, mime TEXT, dimensions TEXT, size_bytes INTEGER, created_at REAL);
        CREATE TABLE IF NOT EXISTS runs (
            id TEXT PRIMARY KEY, session_id TEXT REFERENCES sessions ON DELETE CASCADE,
            started_at REAL, ended_at REAL, status TEXT, counts_json TEXT, metrics_json TEXT);
        CREATE UNIQUE INDEX IF NOT EXISTS one_active_run ON runs(session_id) WHERE status='running';
        CREATE TABLE IF NOT EXISTS event_journal (
            id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT REFERENCES sessions ON DELETE CASCADE,
            run_id TEXT REFERENCES runs ON DELETE CASCADE, type TEXT, payload_json TEXT, created_at REAL);
        CREATE INDEX IF NOT EXISTS journal_session ON event_journal(session_id,id);
        CREATE TABLE IF NOT EXISTS tool_events (
            id TEXT PRIMARY KEY, run_id TEXT REFERENCES runs ON DELETE CASCADE, tool_name TEXT,
            args_json TEXT, output_json TEXT, exit_code INTEGER, status TEXT, started_at REAL, ended_at REAL);
        CREATE TABLE IF NOT EXISTS local_diagnostic_consent (
            session_id TEXT PRIMARY KEY REFERENCES sessions ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS tool_approval_decisions (
            tool_id TEXT PRIMARY KEY REFERENCES tool_events ON DELETE CASCADE,
            source TEXT NOT NULL CHECK(source IN ('automatic','manual')),
            approved INTEGER NOT NULL CHECK(approved IN (0,1)), decided_at REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS task_goals (
            session_id TEXT PRIMARY KEY REFERENCES sessions ON DELETE CASCADE, payload_json TEXT, updated_at REAL);
        CREATE TABLE IF NOT EXISTS host_assessments (
            session_id TEXT PRIMARY KEY REFERENCES sessions ON DELETE CASCADE,
            payload_json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS ez_workspace_read_state (
            session_id TEXT PRIMARY KEY REFERENCES sessions ON DELETE CASCADE,
            payload_json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS defensive_assessments (
            id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions ON DELETE CASCADE,
            created_at REAL NOT NULL, payload_json TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS defensive_assessments_session ON defensive_assessments(session_id, created_at);
        CREATE TABLE IF NOT EXISTS defensive_http_reviews (
            id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions ON DELETE CASCADE,
            evidence_id TEXT NOT NULL, created_at REAL NOT NULL, payload_json TEXT NOT NULL,
            UNIQUE(session_id, evidence_id));
        CREATE INDEX IF NOT EXISTS defensive_http_reviews_session ON defensive_http_reviews(session_id, created_at);
        CREATE TABLE IF NOT EXISTS diagnostic_runs (
            id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions ON DELETE CASCADE,
            revision TEXT NOT NULL, request TEXT NOT NULL, model TEXT NOT NULL, status TEXT NOT NULL,
            commands_json TEXT NOT NULL, results_json TEXT NOT NULL DEFAULT '[]',
            review_json TEXT NOT NULL DEFAULT 'null', note TEXT, created_at REAL NOT NULL, ended_at REAL,
            planning_turns INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS diagnostic_runs_session ON diagnostic_runs(session_id, created_at);
        CREATE TABLE IF NOT EXISTS workspace_objectives (
            id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions ON DELETE CASCADE,
            revision TEXT NOT NULL, state_json TEXT NOT NULL, metrics_json TEXT NOT NULL,
            created_at REAL NOT NULL, updated_at REAL NOT NULL, replans INTEGER NOT NULL DEFAULT 0,
            failure TEXT, failures_json TEXT NOT NULL DEFAULT '[]');
        CREATE INDEX IF NOT EXISTS workspace_objectives_session ON workspace_objectives(session_id, created_at);
        CREATE TABLE IF NOT EXISTS workspace_objective_actions (
            id TEXT PRIMARY KEY, objective_id TEXT NOT NULL REFERENCES workspace_objectives ON DELETE CASCADE,
            task_id TEXT NOT NULL, action TEXT NOT NULL, path TEXT NOT NULL, status TEXT NOT NULL,
            started_at REAL NOT NULL, ended_at REAL, observation_json TEXT);
        CREATE INDEX IF NOT EXISTS workspace_objective_actions_id ON workspace_objective_actions(objective_id, started_at);
        CREATE TABLE IF NOT EXISTS scan_results (
            id TEXT PRIMARY KEY, session_id TEXT REFERENCES sessions ON DELETE CASCADE,
            scope_key TEXT, tool TEXT, args_json TEXT, target TEXT, observed_at REAL,
            stored_at REAL, status TEXT, complete INTEGER, source TEXT, evidence_id TEXT,
            findings_json TEXT, details_json TEXT);
        CREATE INDEX IF NOT EXISTS scans_session ON scan_results(session_id,scope_key,observed_at);
        CREATE TABLE IF NOT EXISTS model_capabilities (
            model_digest TEXT PRIMARY KEY, model_name TEXT, metadata_json TEXT, probe_json TEXT, tested_at REAL);
        """)
        if recover:
            stale = self.rows("SELECT id,session_id FROM runs WHERE status='running'")
            with self.transaction():
                self.conn.execute("UPDATE tool_events SET status='interrupted',ended_at=? WHERE status='running'", (now(),))
                self.conn.execute("UPDATE runs SET status='interrupted', ended_at=? WHERE status='running'", (now(),))
                self.conn.execute("UPDATE sessions SET status='interrupted' WHERE status='running'")
                self.conn.execute("UPDATE sessions SET scope_json=NULL")
                for task in self.rows('SELECT session_id,payload_json FROM task_goals'):
                    payload=json.loads(task['payload_json'])
                    if payload.get('status')=='active':
                        payload['status']='interrupted'
                        payload['checkpoint']={'reason':'Backend restarted; explicit continuation and renewed scope are required', 'at':now(), 'pending':payload.get('pending')}
                        self.conn.execute('UPDATE task_goals SET payload_json=?,updated_at=? WHERE session_id=?',(json.dumps(payload),now(),task['session_id']))
                for run in stale:
                    for tool in self.rows("SELECT id,tool_name FROM tool_events WHERE run_id=? AND status='interrupted'", (run['id'],)):
                        self.event(run['session_id'], run['id'], 'tool_finished', {'tool_id': tool['id'], 'name': tool['tool_name'], 'status': 'interrupted', 'ok': False, 'summary': 'Backend restarted; command was not resumed'})
                    for message in self.messages(run['session_id'], 1000):
                        if message['metadata'].get('run_id') == run['id'] and message['metadata'].get('state') == 'streaming':
                            metadata = {**message['metadata'], 'state': 'complete', 'conversation_kind': 'progress'}
                            self.execute('UPDATE messages SET metadata_json=? WHERE id=?', (json.dumps(metadata), message['id']))
                    mid = self.message(run['session_id'], 'assistant',
                        'Backend restarted. The run was interrupted; partial output and evidence are retained. Renew scope and retry to continue.',
                        metadata={'run_id': run['id'], 'conversation_kind': 'final', 'state': 'complete'})
                    self.event(run['session_id'], run['id'], 'assistant_message', {'message_id': mid, 'content': self.one('SELECT content FROM messages WHERE id=?', (mid,))['content'], 'metadata': {'run_id': run['id'], 'conversation_kind': 'final', 'state': 'complete'}})
                    self.event(run['session_id'], run['id'], 'run_finished', {'reason': 'interrupted'})
        self.private_files()

    def private_files(self):
        for p in self.path.parent.glob(self.path.name + "*"):
            p.chmod(0o600)

    @contextmanager
    def transaction(self):
        with self.lock:
            self.conn.execute("BEGIN IMMEDIATE")
            try:
                yield
                self.conn.execute("COMMIT")
            except BaseException:
                self.conn.execute("ROLLBACK")
                raise

    def execute(self, sql, args=()):
        with self.lock:
            return self.conn.execute(sql, args)

    def rows(self, sql, args=()):
        with self.lock:
            return [dict(r) for r in self.conn.execute(sql, args).fetchall()]

    def one(self, sql, args=()):
        rows = self.rows(sql, args)
        return rows[0] if rows else None

    def local_diagnostic_consent(self, sid):
        return self.one('SELECT 1 FROM local_diagnostic_consent WHERE session_id=?', (sid,)) is not None

    def set_local_diagnostic_consent(self, sid, enabled):
        with self.transaction():
            if enabled == self.local_diagnostic_consent(sid):
                return
            if enabled:
                self.execute('INSERT INTO local_diagnostic_consent(session_id) VALUES (?)', (sid,))
            else:
                self.execute('DELETE FROM local_diagnostic_consent WHERE session_id=?', (sid,))
            self.event(sid, None, 'yolo_changed', {'enabled': enabled})

    def create_session(self, model):
        sid = uid()
        self.execute("INSERT INTO sessions VALUES (?,?,?,?,?,NULL,'idle')", (sid, "New session", model, now(), now()))
        return self.session(sid)

    def session(self, sid):
        s = self.one("SELECT * FROM sessions WHERE id=?", (sid,))
        if s:
            s["scope"] = json.loads(s.pop("scope_json") or "null")
        return s

    def messages(self, sid, limit=100):
        rows = self.rows(
            "SELECT * FROM messages WHERE session_id=? ORDER BY created_at DESC, rowid DESC LIMIT ?",
            (sid, limit),
        )
        # Read the newest records with one index scan, then present them chronologically.
        rows.reverse()
        return [self._decode_message(row) for row in rows]

    @staticmethod
    def _decode_message(row):
        row["attachment_ids"] = json.loads(row.pop("attachment_ids_json"))
        row["metadata"] = json.loads(row.pop("metadata_json"))
        return row

    def latest_user_id(self, sid):
        row = self.one(
            "SELECT id FROM messages WHERE session_id=? AND role='user' "
            "ORDER BY created_at DESC, rowid DESC LIMIT 1", (sid,),
        )
        return row['id'] if row else None

    def latest_user_message(self, sid):
        row = self.one(
            "SELECT * FROM messages WHERE session_id=? AND role='user' "
            "ORDER BY created_at DESC, rowid DESC LIMIT 1", (sid,),
        )
        return self._decode_message(row) if row else None

    def export_message_rows(self, sid: str, limit: int):
        """Read only public transcript fields, ordered by insertion for equal timestamps."""
        return self.rows(
            "SELECT role, content, created_at, attachment_ids_json FROM messages "
            "WHERE session_id=? ORDER BY created_at, rowid LIMIT ?",
            (sid, limit),
        )

    @staticmethod
    def decode_export_messages(rows):
        """Decode the detached rows only after the snapshot lock has been released."""
        for row in rows:
            raw = row.pop("attachment_ids_json")
            if not isinstance(raw, str):
                raise ValueError("Missing attachment references")
            ids = json.loads(raw)
            if not isinstance(ids, list) or any(not isinstance(item, str) or not item.strip() for item in ids):
                raise ValueError("Invalid attachment references")
            row["attachment_ids"] = ids
        return rows

    def message(self, sid, role, content, attachments=None, metadata=None):
        mid = uid()
        self.execute("INSERT INTO messages VALUES (?,?,?,?,?,?,?)", (mid, sid, role, content, now(), json.dumps(attachments or []), json.dumps(metadata or {})))
        self.execute("UPDATE sessions SET updated_at=? WHERE id=?", (now(), sid))
        return mid

    def event(self, sid, rid, kind, payload):
        ts = now()
        cur = self.execute("INSERT INTO event_journal(session_id,run_id,type,payload_json,created_at) VALUES (?,?,?,?,?)", (sid, rid, kind, json.dumps(payload), ts))
        self.execute("DELETE FROM event_journal WHERE session_id=? AND id IN (SELECT id FROM event_journal WHERE session_id=? ORDER BY id DESC LIMIT -1 OFFSET 2000)", (sid, sid))
        return {"event_id": cur.lastrowid, "type": kind, "run_id": rid, "ts": ts, **payload}

    def events(self, sid, after=0):
        rows = self.rows("SELECT * FROM event_journal WHERE session_id=? AND id>? ORDER BY id LIMIT 2000", (sid, after))
        return [{"event_id": r["id"], "type": r["type"], "run_id": r["run_id"], "ts": r["created_at"], **json.loads(r["payload_json"])} for r in rows]

    def close(self):
        self.conn.close()
