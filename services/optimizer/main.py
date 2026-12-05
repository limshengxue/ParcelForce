import os
import time
from contextlib import asynccontextmanager
from functools import partial

import httpx
from openai import AsyncOpenAI
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException as StarletteHTTPException
from solver import solve
from agents import agent_config, agent_readiness, authenticate, generate_heading, router as agent_router
from heading_worker import HeadingRPC, HeadingStoreConfig, HeadingWorker


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.heading_worker = None
    store = HeadingStoreConfig.from_env()
    if store is None or not agent_readiness()["configured"]:
        yield
        return
    config = agent_config()
    # One pooled HTTP client serves all sequential heading model/RPC requests.
    # Neither SDK nor HTTP transport automatically retries an attempted generation.
    async with httpx.AsyncClient(timeout=10) as http:
        async with AsyncOpenAI(
            api_key=config.key, base_url=config.base_url, timeout=config.timeout,
            max_retries=0, http_client=http,
        ) as model_client:
            worker = HeadingWorker(HeadingRPC(http, store), partial(generate_heading, config=config, client=model_client))
            app.state.heading_worker = worker
            # Vercel can suspend an instance after its response finishes. Run
            # queued headings inside the wake request's ASGI background work.
            if not os.environ.get("VERCEL"):
                worker.start()
            try:
                yield
            finally:
                await worker.stop()
                app.state.heading_worker = None


app = FastAPI(title="R-Force optimizer", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
app.include_router(agent_router)


@app.post("/agents/history/wake", status_code=202)
async def wake_headings(request: Request, background_tasks: BackgroundTasks, _config=Depends(authenticate)):
    worker = request.app.state.heading_worker
    if worker is None:
        raise HTTPException(503, "Heading worker storage or model is not configured")
    if os.environ.get("VERCEL"):
        background_tasks.add_task(worker.drain_pending)
    else:
        worker.wake()
    return {"accepted": True}


@app.exception_handler(StarletteHTTPException)
async def public_http_error(_request, error):
    # Agent exceptions contain deliberately public messages, never provider bodies.
    return JSONResponse(status_code=error.status_code, content={"error": str(error.detail)}, headers=error.headers)


@app.exception_handler(RequestValidationError)
async def public_validation_error(_request, _error):
    # Pydantic's normal error payload includes rejected input values. Do not echo
    # untrusted chat context (or an accidentally supplied credential) back to clients.
    return JSONResponse(status_code=422, content={"error": "Request does not match the required versioned service contract"})

@app.get("/", include_in_schema=False)
def root(): return RedirectResponse("/docs")

@app.get("/health")
def health(): return {"ok": True, "solver": "ortools", "agents": agent_readiness()}

@app.post("/optimize")
def optimize(req: dict):
    t0 = time.time()
    out = solve(req)
    print(f"[optimize] vehicles={req['m']} stops={req['k']} served={req['k'] - len(out['dropped'])} dropped={len(out['dropped'])} in {time.time() - t0:.2f}s", flush=True)
    return out
