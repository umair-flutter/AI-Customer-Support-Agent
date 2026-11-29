import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import BackgroundTasks, Depends, FastAPI, File, Form, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import db
from .auth import AdminCtx, admin_ctx
from .config import get_settings
from .jobs import maintenance_loop
from .routers import admin, widget

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(_: FastAPI):
    await db.connect()
    task = asyncio.create_task(maintenance_loop())
    yield
    task.cancel()
    await db.disconnect()


app = FastAPI(title="AI Customer Support Agent", version="1.0.0", lifespan=lifespan)
settings = get_settings()

# Widget endpoints are called from customer websites (any origin; checked per-client
# against allowed_domains). Admin endpoints use bearer tokens, not cookies, so a
# permissive CORS policy does not expose them to CSRF.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Client-Id"],
    max_age=86400,
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    return resp


app.include_router(widget.router)
app.include_router(admin.router)


# Spec alias: POST /ingest (same as /admin/documents/upload)
@app.post("/ingest", tags=["admin"])
async def ingest(bg: BackgroundTasks, files: list[UploadFile] = File(...), is_public: bool = Form(True),
                 ctx: AdminCtx = Depends(admin_ctx)):
    return await admin.upload_documents(bg, files, is_public, ctx)


@app.get("/health")
async def health():
    try:
        await db.pool().fetchval("select 1")
        return {"ok": True}
    except Exception as e:  # noqa: BLE001
        return JSONResponse({"ok": False, "error": str(e)}, status_code=503)
