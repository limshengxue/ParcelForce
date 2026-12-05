"""One bounded worker over durable Supabase RPCs; never requeues attempted jobs."""
import asyncio
import logging
import os
from collections.abc import Awaitable, Callable
from contextlib import suppress
from dataclasses import dataclass
from uuid import uuid4

import httpx
from pydantic import ValidationError

from heading_models import HeadingGenerationError, HeadingInput, HeadingJob, HeadingOutput


logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class HeadingStoreConfig:
    url: str
    key: str

    @classmethod
    def from_env(cls):
        url = os.environ.get("SUPABASE_URL", os.environ.get("NEXT_PUBLIC_SUPABASE_URL", "")).rstrip("/")
        key = os.environ.get("SUPABASE_SECRET_KEY", os.environ.get("SUPABASE_SERVICE_ROLE_KEY", ""))
        return cls(url, key) if url and key else None

    def headers(self) -> dict[str, str]:
        headers = {"apikey": self.key}
        # New Supabase secrets are API keys, not JWTs. Legacy service-role JWTs
        # must also be supplied as bearer authorization for PostgREST.
        if not self.key.startswith("sb_secret_"):
            headers["Authorization"] = f"Bearer {self.key}"
        return headers


class HeadingRPCError(Exception):
    """Sanitized store failure; never retain or log private response bodies."""


class HeadingRPC:
    def __init__(self, client: httpx.AsyncClient, config: HeadingStoreConfig):
        self.client = client
        self.config = config

    async def _call(self, name: str, payload: dict):
        try:
            response = await self.client.post(
                f"{self.config.url}/rest/v1/rpc/{name}",
                headers=self.config.headers(), json=payload, timeout=10,
            )
            response.raise_for_status()
            return response.json()
        except (httpx.HTTPError, ValueError):
            raise HeadingRPCError("Heading storage is unavailable") from None

    async def claim(self, worker_id: str) -> HeadingJob | None:
        result = await self._call("chat_history_claim_heading", {"p_worker_id": worker_id})
        if result is None:
            return None
        try:
            return HeadingJob.model_validate(result)
        except ValidationError:
            # The DB has already recorded the attempt. Its lease will expire as
            # failed, not return to the queue, even if its payload is unusable.
            raise HeadingRPCError("Heading storage returned an invalid job") from None

    async def finish(self, job_id: str, *, heading: str | None = None, error: str | None = None) -> bool:
        result = await self._call("chat_history_finish_heading", {
            "p_job_id": job_id, "p_heading": heading, "p_error": error,
        })
        if not isinstance(result, dict) or type(result.get("published")) is not bool:
            raise HeadingRPCError("Heading storage returned an invalid publication result")
        return result["published"]


class HeadingWorker:
    def __init__(self, rpc: HeadingRPC, generate: Callable[[HeadingInput], Awaitable[HeadingOutput]], *, idle_seconds: float = 60):
        self.rpc = rpc
        self.generate = generate
        self.idle_seconds = idle_seconds
        self.worker_id = str(uuid4())
        self._wake = asyncio.Event()
        self._drain_lock = asyncio.Lock()
        self._task: asyncio.Task | None = None

    def start(self) -> None:
        self._task = asyncio.create_task(self._run(), name="chat-history-headings")

    def wake(self) -> None:
        # Coalesce bursts without spawning extra tasks or concurrent generations.
        self._wake.set()

    async def stop(self) -> None:
        if self._task is not None:
            self._task.cancel()
            with suppress(asyncio.CancelledError):
                await self._task
            self._task = None

    async def _run(self) -> None:
        while True:
            self._wake.clear()
            try:
                await self.drain_pending()
            except HeadingRPCError:
                logger.warning("Heading storage unavailable; queued work awaits a later wake")
            try:
                await asyncio.wait_for(self._wake.wait(), timeout=self.idle_seconds)
            except TimeoutError:
                # This only claims never-attempted queued jobs. SQL expires abandoned
                # running attempts as failures, never as automatic generation retries.
                pass

    async def drain_pending(self) -> None:
        # Coalesce concurrent serverless wake requests within this instance.
        async with self._drain_lock:
            await self._drain()

    async def _drain(self) -> None:
        while (job := await self.rpc.claim(self.worker_id)) is not None:
            try:
                output = await self.generate(HeadingInput(messages=job.messages))
            except asyncio.CancelledError:
                try:
                    async with asyncio.timeout(5):
                        await self.rpc.finish(job.id, error="Heading generation interrupted")
                except (HeadingRPCError, TimeoutError):
                    # If shutdown cannot reach storage, SQL fails the expired lease.
                    pass
                raise
            except HeadingGenerationError:
                await self.rpc.finish(job.id, error="Heading generation failed")
            else:
                # SQL alone decides whether the revision still wins or was deleted.
                # A false result is final; never recreate a thread or retry a job.
                await self.rpc.finish(job.id, heading=output.heading)
