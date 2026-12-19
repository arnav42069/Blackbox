from __future__ import annotations

import asyncio
from typing import Annotated, Literal
import json
import math
import shutil
import stat
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from .build_info import release_info
from .api.auth import Auth, SecurityMiddleware, error_response
from .core.agent import Agent
from .core.host_assessment import load_host_assessment
from .core.report_browser import BrowserApproval, ReportBrowser, ReviewInput
from .core.ollama_client import OllamaClient, OllamaError
from .settings import Preferences, Settings
from .storage.db import Database, now, uid
from .storage import images
from .storage.retention import delete_session_data, prune
from .storage.files import atomic_write, clean_text
from .core.scope import AuthorizationScope, approve_scope
from .tools.ssh import public_profiles


class PanelLayout(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    width: int
    collapsed: bool


class WorkspaceLayout(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    sessions: PanelLayout
    activity: PanelLayout

    def valid_widths(self) -> bool:
        return 150 <= self.sessions.width <= 500 and 200 <= self.activity.width <= 550


class NewSession(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model: str | None = Field(default=None, max_length=160)


class RetryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_model: str = Field(min_length=1, max_length=160)
    expected_message_id: str | None = Field(default=None, min_length=1, max_length=160)


class SessionChanged(Exception):
    pass


class Pair(BaseModel):
    token: str = Field(max_length=128)


class ToggleSetting(BaseModel):
    model_config = ConfigDict(extra='forbid')
    enabled: StrictBool


class Approval(BaseModel):
    approve: bool


class WorkspaceObjectiveInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    instruction: str = Field(min_length=1, max_length=4000)


class WorkspaceObjectiveControl(BaseModel):
    model_config = ConfigDict(extra="forbid")
    objective_id: str = Field(pattern=r'^[a-f0-9]{32}$')


class WorkspaceObjectiveApproval(WorkspaceObjectiveControl):
    revision: str = Field(pattern=r'^[a-f0-9]{32}$')


class DiagnosticApproval(BaseModel):
    model_config = ConfigDict(extra="forbid")
    run_id: str = Field(pattern=r'^[a-f0-9]{32}$')
    revision: str = Field(pattern=r'^[a-f0-9]{32}$')


class DefensiveHTTPReviewInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    evidence_id: str = Field(pattern=r'^[a-f0-9]{32}$')


class DefensiveAssessmentInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    objective: str = Field(min_length=1, max_length=1000)
    endpoints: list[Annotated[str, Field(min_length=1, max_length=2048)]] = Field(max_length=8)


class DefensiveAssessmentAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    assessment_id: str = Field(pattern=r'^[a-f0-9]{32}$')


class AssessmentRouteInput(DefensiveAssessmentAction):
    index: int = Field(strict=True, ge=1, le=8)
    require_vpn: bool = Field(default=False, strict=True)


class ListenerEndpoints(DefensiveAssessmentAction):
    endpoints: list[Annotated[str, Field(min_length=1, max_length=2048)]] = Field(min_length=1, max_length=8)


def create_app(settings: Settings | None = None, transport=None):
    release = release_info()
    settings = settings or Settings()
    settings.prepare()
    db = Database(settings.data_dir / "blackbox.db")
    prune(settings, db)
    auth = Auth(settings.data_dir)
    ollama = OllamaClient(settings, db, transport)
    agent = Agent(settings, db, ollama)
    from .core.workspace_objectives import WorkspaceObjectives
    objectives = WorkspaceObjectives(settings, db, ollama)
    objectives.recover()
    from .core.command_sessions import CommandSessions
    commands = CommandSessions(settings, db, ollama)
    commands.recover()
    from .core.defensive_http_review import DefensiveHTTPReviews
    http_reviews = DefensiveHTTPReviews(settings, db, ollama)
    from .core.defensive_assessment import DefensiveAssessments
    assessments = DefensiveAssessments(db, ollama, http_reviews, settings)
    report_browser = ReportBrowser(db, settings, ollama, http_reviews._scope)
    from .dependencies import detect
    dependencies = detect()

    @asynccontextmanager
    async def lifespan(app):
        yield
        await report_browser.shutdown()
        await commands.shutdown()
        await objectives.shutdown()
        await agent.shutdown()
        await ollama.close()
        db.close()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings, app.state.db, app.state.auth = settings, db, auth
    app.state.ollama, app.state.agent = ollama, agent
    app.state.workspace_objectives = objectives
    app.state.command_sessions = commands
    app.state.defensive_http_reviews = http_reviews
    app.state.dependencies = dependencies
    app.state.draining_events = False
    app.add_middleware(SecurityMiddleware, auth=auth, port=settings.port)

    @app.exception_handler(SessionChanged)
    async def session_changed(request, exc):
        return error_response("SESSION_CHANGED", str(exc), 409)

    @app.exception_handler(HTTPException)
    async def http_error(request, exc):
        return error_response({400: "VALIDATION", 403: "SCOPE_DENIED", 404: "NOT_FOUND", 409: "RUN_ACTIVE", 413: "IMAGE_TOO_LARGE", 429: "BUDGET", 503: "OLLAMA_UNAVAILABLE"}.get(exc.status_code, "REQUEST_FAILED"), str(exc.detail), exc.status_code)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        return error_response("VALIDATION", "; ".join(str(e["msg"]) for e in exc.errors()), 400)

    @app.exception_handler(ValueError)
    async def value_error(request, exc):
        return error_response("VALIDATION", str(exc), 400)

    @app.exception_handler(OllamaError)
    async def ollama_error(request, exc):
        return error_response("OLLAMA_UNAVAILABLE", str(exc), 503)

    def session(sid):
        result = db.session(sid)
        if not result:
            raise HTTPException(404, "Session not found")
        return result

    def idle(sid):
        session(sid)
        if agent.active(sid) or objectives.busy(sid) or commands.busy(sid) or sid in report_browser.busy:
            raise HTTPException(409, "Run already active; stop it before changing this session")

    @app.get("/api/health")
    async def health():
        record=getattr(app.state,'instance_record',{})
        return {"ok": True, **release, "instance_id":record.get('id'), "pid":record.get('pid')}

    @app.post("/api/pair")
    async def pair(body: Pair):
        token = auth.exchange(body.token)
        if not token:
            raise HTTPException(401, "Pairing link expired or already used. Run blackbox pair for a new link.")
        return {"token": token}

    @app.get("/api/config")
    async def config():
        return settings.prefs.model_dump()

    layout_file = settings.config_dir / 'workspace-layout.json'
    layout_limit = 64 * 1024

    @app.get("/api/workspace-layout")
    async def get_workspace_layout():
        try:
            if not stat.S_ISREG(layout_file.stat().st_mode):
                raise ValueError("Invalid layout file")
            with layout_file.open("rb") as stream:
                raw = stream.read(layout_limit + 1)
            if len(raw) > layout_limit:
                raise ValueError("Oversized layout")
            saved = WorkspaceLayout.model_validate_json(raw)
        except FileNotFoundError:
            return None
        except (OSError, ValueError):
            # Never echo stored data or signal an empty layout eligible for migration.
            raise HTTPException(500, 'Could not read saved workspace layout') from None
        if not saved.valid_widths():
            raise HTTPException(500, 'Could not read saved workspace layout')
        return saved

    @app.put("/api/workspace-layout")
    async def set_workspace_layout(body: WorkspaceLayout):
        if not body.valid_widths():
            raise HTTPException(422, 'Sidebar width is out of range')
        try:
            layout_file.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            atomic_write(layout_file, body.model_dump_json().encode())
        except OSError:
            raise HTTPException(500, 'Could not save workspace layout') from None
        return body

    def require_idle_settings():
        if (any(agent.active(sid) for sid in agent.tasks) or objectives.active or objectives.planning
                or commands.active or commands.planning or report_browser.busy):
            raise HTTPException(409, "Stop active runs before changing settings")

    @app.patch("/api/config")
    async def update_config(body: Preferences):
        require_idle_settings()
        settings.save_preferences(body)
        prune(settings, db)
        return body.model_dump()

    @app.patch("/api/config/ez")
    async def set_ez_mode(body: ToggleSetting):
        require_idle_settings()
        prefs = settings.prefs.model_copy(update={'ez': body.enabled})
        settings.save_preferences(prefs)
        return prefs.model_dump()

    @app.get("/api/preflight")
    async def preflight():
        try:
            models = await ollama.models()
            state = {"connected": True, "models": len(models), "message": "Connected" if models else "No models installed. Run ollama pull qwen3.5:4b"}
        except OllamaError as e:
            state = {"connected": False, "message": str(e)}
        return {"conversation_protocol": 1, "release": release, "ollama": state, "dependencies": dependencies, "binaries": {name: bool(shutil.which(name)) for name in ("ping", "nmap", "curl", "whatweb", "ffuf", "ssh", "grim", "wl-paste")}, "ssh_agent": bool(__import__("os").environ.get("SSH_AUTH_SOCK")), "storage": "private", "port": settings.port}

    @app.get("/api/models")
    async def models():
        return await ollama.models(refresh=True)

    @app.post("/api/models/{model:path}/probe")
    async def probe(model: str):
        return await ollama.probe(model)

    @app.post("/api/sessions")
    async def new_session(body: NewSession):
        return db.create_session(Preferences(model=body.model or settings.prefs.model).model)

    @app.get("/api/sessions")
    async def sessions():
        return db.rows("SELECT id,title,model,status,updated_at FROM sessions ORDER BY updated_at DESC LIMIT 200")

    @app.get("/api/sessions/{sid}")
    async def get_session(sid: str):
        from .core.goals import GoalController
        saved=session(sid)
        goal = GoalController.load(db, sid)
        availability=await ollama.selection_status(saved['model'])
        return {**saved, 'latest_user_message_id':db.latest_user_id(sid),
                'yolo_enabled':db.local_diagnostic_consent(sid), 'model_availability':availability, 'task_goal':goal.model_dump() if goal else None,
                'host_assessment':load_host_assessment(db, sid), "messages": db.messages(sid), "events": db.events(sid)}

    @app.get("/api/sessions/{sid}/yolo")
    async def get_local_diagnostic_consent(sid: str):
        session(sid)
        return {'enabled': db.local_diagnostic_consent(sid)}

    @app.put("/api/sessions/{sid}/yolo")
    async def set_local_diagnostic_consent(sid: str, body: ToggleSetting):
        session(sid)
        db.set_local_diagnostic_consent(sid, body.enabled)
        return {'enabled': body.enabled}

    @app.patch("/api/sessions/{sid}")
    async def update_session(sid: str, body: NewSession):
        idle(sid)
        prefs = Preferences(model=body.model or settings.prefs.model)
        await ollama.capabilities(prefs.model)
        idle(sid)
        db.execute("UPDATE sessions SET model=? WHERE id=?", (prefs.model, sid))
        return session(sid)

    @app.get("/api/sessions/{sid}/workspace-objective")
    async def get_workspace_objective(sid: str):
        session(sid)
        return objectives.load(sid)

    @app.post("/api/sessions/{sid}/workspace-objective/plan")
    async def plan_workspace_objective(sid: str, body: WorkspaceObjectiveInput):
        idle(sid)
        return await objectives.propose(sid, session(sid)["model"], body.instruction)

    @app.post("/api/sessions/{sid}/workspace-objective/replan")
    async def replan_workspace_objective(sid: str):
        idle(sid)
        return await objectives.propose(sid, session(sid)["model"], "", replan=True)

    @app.post("/api/sessions/{sid}/workspace-objective/run", status_code=202)
    async def run_workspace_objective(sid: str, body: WorkspaceObjectiveApproval):
        idle(sid)
        objectives.begin(sid, body.objective_id, body.revision)
        return {"accepted": True}

    @app.post("/api/sessions/{sid}/workspace-objective/stop")
    async def stop_workspace_objective(sid: str):
        session(sid)
        objectives.stop(sid)
        return {"accepted": True}

    @app.post("/api/sessions/{sid}/workspace-objective/pause")
    async def pause_workspace_objective(sid: str, body: WorkspaceObjectiveControl):
        session(sid)
        objectives.pause(sid, body.objective_id)
        return {"accepted": True}

    @app.post("/api/sessions/{sid}/workspace-objective/cancel")
    async def cancel_workspace_objective(sid: str, body: WorkspaceObjectiveControl):
        session(sid)
        objectives.cancel(sid, body.objective_id)
        return {"accepted": True}

    @app.get("/api/sessions/{sid}/diagnostics")
    async def get_diagnostics(sid: str):
        session(sid)
        return commands.load(sid)

    @app.post("/api/sessions/{sid}/diagnostics/plan")
    async def plan_diagnostics(sid: str, body: WorkspaceObjectiveInput):
        idle(sid)
        return await commands.propose(sid, session(sid)["model"], body.instruction)

    @app.post("/api/sessions/{sid}/diagnostics/run", status_code=202)
    async def run_diagnostics(sid: str, body: DiagnosticApproval):
        idle(sid)
        commands.begin(sid, body.run_id, body.revision)
        return {"accepted": True}

    @app.post("/api/sessions/{sid}/diagnostics/stop")
    async def stop_diagnostics(sid: str):
        session(sid)
        commands.stop(sid)
        return {"accepted": True}

    @app.get("/api/sessions/{sid}/report-browser")
    async def get_report_browser(sid: str):
        session(sid)
        return {"review": report_browser.load(sid)}

    @app.post("/api/sessions/{sid}/report-browser")
    async def create_report_browser(sid: str, body: ReviewInput):
        idle(sid)
        async with report_browser.operation(sid):
            return report_browser.create(sid, body)

    @app.post("/api/sessions/{sid}/report-browser/approve")
    async def approve_report_browser(sid: str, body: BrowserApproval):
        idle(sid)
        async with report_browser.operation(sid):
            return await report_browser.approve(sid, body.proposal_id)

    @app.post("/api/sessions/{sid}/report-browser/{action}")
    async def control_report_browser(sid: str, action: Literal["propose", "close", "screenshot", "interpret"]):
        idle(sid)
        async with report_browser.operation(sid):
            if action == "propose":
                return await report_browser.propose(sid)
            if action == "close":
                return await report_browser.close(sid)
            return await report_browser.capture(sid, interpret=action == "interpret")

    @app.get("/api/sessions/{sid}/defensive-http-review")
    async def get_defensive_http_review(sid: str):
        session(sid)
        return http_reviews.load(sid)

    @app.post("/api/sessions/{sid}/defensive-http-review")
    async def generate_defensive_http_review(sid: str, body: DefensiveHTTPReviewInput):
        idle(sid)
        return await http_reviews.generate(sid, session(sid)["model"], body.evidence_id)

    @app.get("/api/sessions/{sid}/defensive-assessment")
    async def get_defensive_assessment(sid: str):
        session(sid)
        return assessments.load(sid)

    @app.post("/api/sessions/{sid}/defensive-assessment")
    async def create_defensive_assessment(sid: str, body: DefensiveAssessmentInput):
        idle(sid)
        return assessments.create(sid, body.objective, body.endpoints)

    @app.post("/api/sessions/{sid}/defensive-assessment/approve-listeners")
    async def approve_listener_endpoints(sid: str, body: ListenerEndpoints):
        idle(sid)
        return assessments.approve_listeners(sid, body.assessment_id, body.endpoints)

    @app.post("/api/sessions/{sid}/defensive-assessment/route")
    async def get_assessment_route(sid: str, body: AssessmentRouteInput):
        idle(sid)
        return await assessments.route(sid, body.assessment_id, body.index, agent.registry.runner,
                                       require_vpn=body.require_vpn)

    @app.post("/api/sessions/{sid}/defensive-assessment/{action}")
    async def control_defensive_assessment(
        sid: str, action: Literal['approve', 'pause', 'resume', 'cancel', 'recommend', 'finalize', 'renew', 'listeners'],
        body: DefensiveAssessmentAction,
    ):
        saved = session(sid)
        if action == 'listeners':
            idle(sid)
            return await assessments.listeners(sid, body.assessment_id, agent.registry.runner)
        if action == 'renew':
            idle(sid)
            return assessments.renew(sid, body.assessment_id)
        if action in {'recommend', 'finalize'}:
            idle(sid)
            return await assessments.analyze(sid, body.assessment_id, saved["model"], finalize=action == 'finalize')
        snapshot = assessments.control(sid, body.assessment_id, action)
        if action == 'cancel' and any(item['attempt'] and item['attempt']['run_status'] == 'running'
                                      for item in snapshot['progress']):
            await agent.cancel(sid)
            return assessments.load(sid)['assessment']
        return snapshot

    @app.get("/api/ssh-profiles")
    async def ssh_profiles():
        try:
            return public_profiles(settings)
        except ValueError as e:
            raise HTTPException(400, str(e))

    @app.put("/api/sessions/{sid}/scope")
    async def set_scope(sid: str, body: AuthorizationScope):
        idle(sid)
        try:
            approved = await approve_scope(body)
        except (ValueError, OSError) as e:
            raise HTTPException(400, str(e))
        idle(sid)
        previous=session(sid).get('scope') or {}
        from .core.scans import scope_key
        with db.transaction():
            db.execute("UPDATE sessions SET scope_json=? WHERE id=?", (json.dumps(approved), sid))
            db.event(sid, None, 'scope_saved', {'scope_key': scope_key(approved)})
        if previous and previous!=approved:
            from .core.goals import GoalController
            goal=GoalController.load(db,sid)
            db.event(sid,None,'target_context_changed',{'previous_targets':previous.get('allowed_targets',[]),'targets':approved['allowed_targets'],'reason':'Authorization changed. Prior findings remain historical and must not be assumed current.'})
            if goal:
                goal.status='needs_access'
                goal.result=None
                goal.pending=None
                goal.pending_steps=[]
                goal.attempts={}
                goal.hypotheses=[]
                goal.verified_findings=[]
                goal.candidates=[]
                goal.remote_files=[]
                goal.scope_key=''
                goal.checkpoint={'reason':'Scope changed; confirm the exact target before continuing.','at':now()}
                db.execute('UPDATE task_goals SET payload_json=?,updated_at=? WHERE session_id=?',(goal.model_dump_json(),now(),sid))
        return session(sid)

    @app.post("/api/sessions/{sid}/approvals/{tid}")
    async def approve(sid: str, tid: str, body: Approval):
        item = agent.approvals.get(tid)
        if not item or item[0] != sid or item[1].done():
            raise HTTPException(404, "Approval expired")
        item[1].set_result(body.approve)
        return {"ok": True}

    def ensure_model(sid, expected):
        idle(sid)
        if session(sid)["model"] != expected:
            raise SessionChanged("Session model changed. Review the selection before sending again.")

    async def check_message_model(sid, model, has_images):
        ensure_model(sid, model)
        await ollama.capabilities(model)
        ensure_model(sid, model)
        if has_images:
            try:
                await ollama.vision_model(model)
            except OllamaError as e:
                raise HTTPException(400, str(e))
            ensure_model(sid, model)

    @app.post("/api/sessions/{sid}/messages")
    async def send_message(sid: str, request: Request):
        idle(sid)
        model = session(sid)["model"]
        normalized = []
        async with request.form(max_files=4, max_fields=4, max_part_size=9 * 1024 * 1024) as form:
            text = clean_text(str(form.get("text", ""))).strip()
            if "expected_model" in form:
                ensure_model(sid, form["expected_model"])
            uploads = form.getlist("images")
            assessment_id = form.get("assessment_id")
            if len(uploads) > 4:
                raise HTTPException(400, "Maximum four images per message")
            if (not text and not uploads) or len(text) > 16000:
                raise HTTPException(400, "Provide a message or images (maximum 16000 characters)")
            for position, upload in enumerate(uploads, 1):
                prefix = f"Image {position} of {len(uploads)}. " if len(uploads) > 1 else ""
                if not hasattr(upload, 'read'):
                    raise HTTPException(400, prefix + "Images must be multipart file uploads")
                data = await upload.read(images.MAX_BYTES + 1)
                if len(data) > images.MAX_BYTES:
                    raise HTTPException(413, prefix + "Image exceeds 8 MiB")
                try:
                    normalized.append(await asyncio.to_thread(images.normalize, data))
                except ValueError as e:
                    raise HTTPException(400, prefix + str(e))
        await check_message_model(sid, model, bool(normalized))
        assessment_guard = None
        if assessment_id is not None:
            if normalized:
                raise ValueError('An assessment HEAD request cannot include attachments.')
            assessment_guard = assessments.validate_draft(sid, assessment_id, text)
        metadata = {'defensive_assessment_id': assessment_id} if assessment_id is not None else {}
        rid = uid()
        with images.message_transaction(settings, db, sid, normalized) as stored:
            mid = db.message(sid, "user", text, attachments=[a[0] for a in stored], metadata=metadata)
            db.execute("INSERT INTO runs VALUES (?,?,?,NULL,'running','{}','{}')", (rid, sid, now()))
            db.event(sid, rid, 'user_message', {'message_id':mid, 'content':text, 'attachment_ids':[a[0] for a in stored], 'metadata':metadata})
            db.execute("UPDATE sessions SET title=CASE WHEN title='New session' THEN ? ELSE title END,status='running' WHERE id=?", ((text or 'Image analysis')[:64], sid))
        agent.start(sid, rid, assessment_guard)
        return {"run_id": rid}

    @app.post("/api/sessions/{sid}/retry")
    async def retry(sid: str, body: RetryRequest | None = None):
        idle(sid)
        if body is not None:
            ensure_model(sid, body.expected_model)
        last = db.latest_user_message(sid)
        if body and 'expected_message_id' in body.model_fields_set:
            if body.expected_message_id != (last['id'] if last else None):
                raise SessionChanged('The last message changed. Review the session before retrying.')
        if last is None:
            raise HTTPException(400, 'No message to retry')
        await check_message_model(sid, session(sid)['model'], bool(last['attachment_ids']))
        assessment_id = last['metadata'].get('defensive_assessment_id')
        metadata = {}
        assessment_guard = None
        if assessment_id is not None:
            assessment_guard = assessments.validate_draft(sid, assessment_id, last['content'])
            metadata['defensive_assessment_id'] = assessment_id
        rid = uid()
        with db.transaction():
            if db.latest_user_id(sid) != last['id']:
                raise SessionChanged('The last message changed. Review the session before retrying.')
            mid = db.message(sid, 'user', last['content'], attachments=last['attachment_ids'], metadata=metadata)
            db.execute("INSERT INTO runs VALUES (?,?,?,NULL,'running','{}','{}')", (rid, sid, now()))
            db.event(sid, rid, 'user_message', {'message_id':mid, 'content':last['content'], 'attachment_ids':last['attachment_ids'], 'metadata':metadata})
            db.execute("UPDATE sessions SET status='running' WHERE id=?", (sid,))
        agent.start(sid, rid, assessment_guard)
        return {'run_id': rid}

    @app.get("/api/sessions/{sid}/attachments/{aid}")
    async def attachment(sid: str, aid: str):
        session(sid)
        row = db.one('SELECT * FROM attachments WHERE session_id=? AND id=?', (sid, aid))
        try:
            data = await asyncio.to_thread(images.read_attachment, settings, row)
        except images.AttachmentUnavailable:
            raise HTTPException(404, "Attachment not found") from None
        return Response(data, media_type=row["mime"], headers={"Cache-Control": "no-store"})

    @app.get("/api/sessions/{sid}/export")
    def export(sid: str):
        # FastAPI runs sync handlers in a worker. Encode here to keep JSON work there too.
        from .storage.files import clean_value
        limit = 10_000
        # Keep the session and transcript consistent, but release the lock before redaction.
        with db.lock:
            s = session(sid)
            rows = db.export_message_rows(sid, limit + 1)
        if len(rows) > limit:
            raise HTTPException(422, f"Session exceeds the {limit:,}-message export limit. No file was created.")
        try:
            messages = db.decode_export_messages(rows)
        except (ValueError, RecursionError):
            raise HTTPException(422, "Cannot export this session because its attachment references are invalid.") from None
        if not isinstance(s['title'], str) or not isinstance(s['model'], str) or any(
            not isinstance(row['role'], str) or not isinstance(row['content'], str)
            or not isinstance(row['created_at'], (int, float)) or not math.isfinite(row['created_at'])
            for row in messages
        ):
            raise HTTPException(422, "Cannot export this session because it contains invalid transcript data.")
        return JSONResponse(clean_value({
            'title': s['title'],
            'model': s['model'],
            'messages': messages,
        }))

    @app.get("/api/sessions/{sid}/events")
    async def events(sid: str, request: Request, after: int = 0):
        session(sid)
        try:
            after = max(after, int(request.headers.get("last-event-id", "0")))
        except ValueError:
            raise HTTPException(400, "Invalid event cursor")
        async def stream():
            cursor = after
            earliest = db.one('SELECT MIN(id) AS first FROM event_journal WHERE session_id=?', (sid,))['first']
            if after and earliest and after < earliest - 1:
                # A retained snapshot repairs clients older than the bounded journal.
                yield 'data: ' + json.dumps({'type': 'resync_required', 'event_id': earliest - 1}) + '\n\n'
            while not app.state.draining_events and not await request.is_disconnected():
                for event in db.events(sid, cursor):
                    cursor = event["event_id"]
                    yield f"id: {cursor}\ndata: {json.dumps(event)}\n\n"
                yield ": heartbeat\n\n"
                await asyncio.sleep(0.25)
        return StreamingResponse(stream(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache"})

    @app.post("/api/sessions/{sid}/cancel")
    async def cancel(sid: str):
        session(sid)
        await agent.cancel(sid)
        return {"status": db.session(sid)["status"]}

    @app.get("/api/sessions/{sid}/tool-events")
    async def tool_events(sid: str):
        session(sid)
        return db.rows('''SELECT t.*, a.source AS approval_source, a.approved, a.decided_at
                       FROM tool_events t JOIN runs r ON t.run_id=r.id
                       LEFT JOIN tool_approval_decisions a ON a.tool_id=t.id
                       WHERE r.session_id=? ORDER BY t.started_at LIMIT 1000''', (sid,))

    @app.delete("/api/sessions/{sid}")
    async def delete_session(sid: str):
        session(sid)
        if objectives.busy(sid) or commands.busy(sid) or sid in report_browser.busy:
            raise HTTPException(409, 'Stop the active diagnostics or workspace objective before deleting this session.')
        await agent.cancel(sid)
        await report_browser.dispose(sid)
        delete_session_data(settings, db, sid)
        return {"ok": True}

    if (settings.frontend_dir / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=settings.frontend_dir / "assets"), name="assets")

    @app.get("/")
    async def index():
        index_path = settings.frontend_dir / "index.html"
        if not index_path.exists():
            return error_response("UI_NOT_BUILT", "Run: cd frontend && npm ci && npm run build", 503)
        return FileResponse(index_path)

    return app
