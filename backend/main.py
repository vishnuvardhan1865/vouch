"""
Vouch - Fast & Calm AI Hallucination & Fact Checker
---------------------------------------------------
Tagline: "A second opinion on any AI's answer."
Motto:   "Vouch gives warnings, not verdicts."
"""

import json
import time
import uuid
import asyncio
from typing import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse, FileResponse
from fastapi.staticfiles import StaticFiles

from . import config
from . import db
from .models import CheckRequest, FeedbackRequest, ClaimVerificationResult
from .llm import LLMClient
from .extract import extract_claims, triage_claims
from .verify import verify_single_claim


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initializes the database schema on startup."""
    db.init_db()
    yield


app = FastAPI(
    title=config.APP_NAME,
    description="A second opinion on any AI's answer.",
    lifespan=lifespan,
    docs_url="/docs" if config.DEBUG else None,
)

# Security: CORS restricted to localhost for safety
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:8000",
        "http://127.0.0.1:8000",
        f"http://localhost:{config.PORT}",
        f"http://127.0.0.1:{config.PORT}",
    ],
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


@app.get("/health")
def health_check():
    """Health check endpoint to verify database connectivity and configuration."""
    try:
        stats = db.get_stats()
        db_healthy = True
    except Exception:
        db_healthy = False
        stats = {}

    return {
        "status": "ok" if db_healthy else "degraded",
        "app": config.APP_NAME,
        "mock_mode": config.MOCK_MODE,
        "search_provider": config.SEARCH_PROVIDER,
        "db_connected": db_healthy,
        "stats": stats,
    }


@app.get("/api/stats")
def get_stats():
    """Returns high-level statistics from the SQLite database."""
    return db.get_stats()


@app.post("/api/feedback")
def submit_feedback(payload: FeedbackRequest):
    """Records user feedback ('Was this flag correct? Yes / No')."""
    try:
        feedback_id = db.save_feedback(
            session_id=payload.session_id,
            claim_text=payload.claim_text,
            assigned_verdict=payload.assigned_verdict,
            user_agreed=payload.user_agreed,
            feedback_notes=payload.feedback_notes,
        )
        return {"status": "success", "feedback_id": feedback_id}
    except Exception as e:
        raise HTTPException(status_code=500, detail="Failed to save feedback")


async def real_verification_stream(text: str, session_id: str) -> AsyncGenerator[str, None]:
    """
    Live verification stream:
    1. Extracts atomic claims via LLM.
    2. Silently drops non-checkable claims (opinions/advice).
    3. Verifies each checkable claim against web search (DuckDuckGo + Wikipedia).
    4. Streams results claim by claim smoothly to the browser.
    """
    start_time = time.time()
    llm_client = LLMClient()

    try:
        all_claims = await extract_claims(text, llm_client)
        checkable_claims, ignored_claims = triage_claims(all_claims)
    except Exception as e:
        yield f"event: error\ndata: {json.dumps({'message': 'Could not extract claims'})}\n\n"
        return

    total_claims = len(all_claims)
    total_checkable = len(checkable_claims)

    yield f"event: start\ndata: {json.dumps({'total_claims': total_claims, 'checkable': total_checkable, 'session_id': session_id})}\n\n"

    if total_checkable == 0:
        yield f"event: done\ndata: {json.dumps({'session_id': session_id, 'total_claims': total_claims, 'checkable': 0, 'correct_count': 0, 'not_sure_count': 0, 'wrong_count': 0, 'latency_ms': 0})}\n\n"
        return

    correct_count = 0
    not_sure_count = 0
    wrong_count = 0

    # Stream claim results sequentially to eliminate rate-limit spikes and provide immediate feedback
    for idx, claim in enumerate(checkable_claims, start=1):
        result: ClaimVerificationResult = await verify_single_claim(claim, llm_client)

        if result.verdict == "CORRECT":
            correct_count += 1
        elif result.verdict == "NOT_SURE":
            not_sure_count += 1
        elif result.verdict == "WRONG":
            wrong_count += 1

        claim_payload = {
            "id": result.id,
            "sentence": result.original_sentence,
            "claim_text": result.claim_text,
            "verdict": result.verdict,
            "importance": result.importance,
            "reason": result.reason,
            "sources": [{"title": s.title, "url": s.url} for s in result.sources],
            "correction": result.correction,
            "is_cached": result.is_cached,
            "current_index": idx,
            "total_checkable": total_checkable,
        }
        yield f"event: claim_result\ndata: {json.dumps(claim_payload)}\n\n"

        progress_payload = {
            "current": idx,
            "total": total_checkable,
            "percentage": int((idx / max(total_checkable, 1)) * 100),
        }
        yield f"event: progress\ndata: {json.dumps(progress_payload)}\n\n"

    latency_ms = int((time.time() - start_time) * 1000)

    try:
        db.save_session(
            session_id=session_id,
            total_claims=total_claims,
            checkable_claims=total_checkable,
            correct_count=correct_count,
            not_sure_count=not_sure_count,
            wrong_count=wrong_count,
            latency_ms=latency_ms,
        )
    except Exception:
        pass

    summary = {
        "session_id": session_id,
        "total_claims": total_claims,
        "checkable": total_checkable,
        "correct_count": correct_count,
        "not_sure_count": not_sure_count,
        "wrong_count": wrong_count,
        "latency_ms": latency_ms,
    }
    yield f"event: done\ndata: {json.dumps(summary)}\n\n"


async def mock_verification_stream(text: str, session_id: str) -> AsyncGenerator[str, None]:
    """Mock stream fallback when MOCK_MODE=True."""
    claims = [
        {
            "id": "c1",
            "sentence": "The Eiffel Tower was completed in 1889 as the entrance arch for the World's Fair.",
            "claim_text": "The Eiffel Tower was completed in 1889",
            "type": "fact",
            "checkable": True,
            "importance": "high",
            "verdict": "CORRECT",
            "reason": "Verified by historical records of the 1889 Exposition Universelle.",
            "sources": [{"title": "Official Eiffel Tower Site", "url": "https://www.toureiffel.paris/en"}],
            "correction": None,
        }
    ]
    checkable_claims = [c for c in claims if c.get("checkable", True)]
    total_checkable = len(checkable_claims)
    yield f"event: start\ndata: {json.dumps({'total_claims': len(claims), 'checkable': total_checkable, 'session_id': session_id})}\n\n"

    for idx, c in enumerate(checkable_claims, start=1):
        await asyncio.sleep(0.5)
        payload = {
            "id": c["id"],
            "sentence": c["sentence"],
            "claim_text": c["claim_text"],
            "verdict": c["verdict"],
            "importance": c["importance"],
            "reason": c["reason"],
            "sources": c.get("sources", []),
            "correction": c.get("correction"),
            "current_index": idx,
            "total_checkable": total_checkable,
        }
        yield f"event: claim_result\ndata: {json.dumps(payload)}\n\n"
        yield f"event: progress\ndata: {json.dumps({'current': idx, 'total': total_checkable, 'percentage': int((idx / max(total_checkable, 1)) * 100)})}\n\n"

    yield f"event: done\ndata: {json.dumps({'session_id': session_id, 'total_claims': len(claims), 'checkable': total_checkable, 'correct_count': total_checkable, 'not_sure_count': 0, 'wrong_count': 0, 'latency_ms': 500})}\n\n"


@app.post("/api/check")
async def check_text(payload: CheckRequest):
    """Core verification endpoint streaming claim verdicts via SSE."""
    if len(payload.text.strip()) == 0:
        raise HTTPException(status_code=400, detail="Please paste some text to check.")

    if len(payload.text) > config.MAX_INPUT_CHARS:
        raise HTTPException(
            status_code=400,
            detail=f"Text exceeds maximum allowed length of {config.MAX_INPUT_CHARS} characters.",
        )

    session_id = str(uuid.uuid4())

    generator = (
        mock_verification_stream(payload.text, session_id)
        if config.MOCK_MODE
        else real_verification_stream(payload.text, session_id)
    )

    return StreamingResponse(
        generator,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


frontend_dir = config.BASE_DIR / "frontend"
if frontend_dir.exists():
    app.mount("/static", StaticFiles(directory=str(frontend_dir)), name="static")

    @app.get("/")
    def serve_index():
        return FileResponse(str(frontend_dir / "index.html"))
