"""
Vouch Database Access Layer (backend/db.py)
-------------------------------------------
Handles all SQLite operations using the standard library `sqlite3`.
No ORM is used — all queries are written in raw SQL with parameter
placeholders (?) to ensure security and practice clean database concepts.
"""

import json
import hashlib
import sqlite3
from typing import Optional, Dict, Any, List
from . import config


def get_db_connection() -> sqlite3.Connection:
    """
    Creates and returns a connection to the SQLite database.
    Setting row_factory = sqlite3.Row enables dict-like column access
    e.g., row["claim_text"] instead of row[0].
    """
    conn = sqlite3.connect(config.DATABASE_PATH)
    conn.row_factory = sqlite3.Row
    # Enable WAL mode for better concurrency during reads and writes
    conn.execute("PRAGMA journal_mode=WAL;")
    return conn


def init_db() -> None:
    """
    Executes schema.sql to create all necessary tables and indexes.
    Safe to run repeatedly because CREATE TABLE IF NOT EXISTS is used.
    """
    with open(config.SCHEMA_PATH, "r", encoding="utf-8") as f:
        schema_sql = f.read()

    with get_db_connection() as conn:
        conn.executescript(schema_sql)
        conn.commit()


def compute_claim_hash(claim_text: str) -> str:
    """
    Computes a deterministic SHA-256 hash of normalized claim text.
    Lowercasing and stripping whitespace ensures identical claims match
    regardless of minor spacing or casing differences.
    """
    normalized = " ".join(claim_text.strip().lower().split())
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def get_cached_claim(claim_hash: str) -> Optional[Dict[str, Any]]:
    """
    Look up a claim in the cache. Only returns the row if it was
    created within the last CACHE_TTL_DAYS (default 7 days).
    """
    sql = """
        SELECT claim_hash, claim_text, verdict, reason, sources_json, correction, created_at
        FROM claim_cache
        WHERE claim_hash = ?
          AND datetime(created_at, '+' || ? || ' days') >= datetime('now')
        LIMIT 1;
    """
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(sql, (claim_hash, config.CACHE_TTL_DAYS))
        row = cursor.fetchone()
        if not row:
            return None

        return {
            "claim_hash": row["claim_hash"],
            "claim_text": row["claim_text"],
            "verdict": row["verdict"],
            "reason": row["reason"],
            "sources": json.loads(row["sources_json"]),
            "correction": row["correction"],
            "created_at": row["created_at"],
        }


def save_cached_claim(
    claim_hash: str,
    claim_text: str,
    verdict: str,
    reason: str,
    sources: List[Dict[str, Any]],
    correction: Optional[str] = None
) -> None:
    """
    Inserts or updates a verified claim in the cache.
    Using INSERT OR REPLACE keeps the cache fresh if a claim is re-checked.
    """
    sql = """
        INSERT OR REPLACE INTO claim_cache
        (claim_hash, claim_text, verdict, reason, sources_json, correction, created_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'));
    """
    sources_json = json.dumps(sources)
    with get_db_connection() as conn:
        conn.execute(sql, (claim_hash, claim_text, verdict, reason, sources_json, correction))
        conn.commit()


def save_session(
    session_id: str,
    total_claims: int,
    checkable_claims: int,
    correct_count: int,
    not_sure_count: int,
    wrong_count: int,
    latency_ms: int
) -> None:
    """Records high-level session metrics for a verification run."""
    sql = """
        INSERT INTO check_sessions
        (id, total_claims, checkable_claims, correct_count, not_sure_count, wrong_count, latency_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?);
    """
    with get_db_connection() as conn:
        conn.execute(
            sql,
            (session_id, total_claims, checkable_claims, correct_count, not_sure_count, wrong_count, latency_ms)
        )
        conn.commit()


def save_feedback(
    session_id: Optional[str],
    claim_text: str,
    assigned_verdict: str,
    user_agreed: bool,
    feedback_notes: Optional[str] = None
) -> int:
    """
    Records user feedback for a flagged claim ('Was this flag correct? Yes / No').
    Returns the newly inserted row ID.
    """
    sql = """
        INSERT INTO flag_feedback
        (session_id, claim_text, assigned_verdict, user_agreed)
        VALUES (?, ?, ?, ?);
    """
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(sql, (session_id, claim_text, assigned_verdict, 1 if user_agreed else 0))
        conn.commit()
        return cursor.lastrowid or 0


def get_stats() -> Dict[str, Any]:
    """Retrieves quick summary statistics for display or debugging."""
    with get_db_connection() as conn:
        cur = conn.cursor()
        cur.execute("SELECT COUNT(*) AS total_sessions FROM check_sessions;")
        total_sessions = cur.fetchone()["total_sessions"]

        cur.execute("SELECT COUNT(*) AS total_cached FROM claim_cache;")
        total_cached = cur.fetchone()["total_cached"]

        cur.execute("SELECT COUNT(*) AS total_feedback FROM flag_feedback;")
        total_feedback = cur.fetchone()["total_feedback"]

        return {
            "total_sessions": total_sessions,
            "total_cached_claims": total_cached,
            "total_user_feedbacks": total_feedback,
        }
