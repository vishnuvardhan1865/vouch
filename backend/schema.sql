-- =============================================================================
-- Vouch Database Schema (SQLite)
--
-- Why raw SQL?
-- Writing queries by hand without an ORM gives you direct control over performance,
-- helps you understand relational indexing, and avoids heavy dependencies.
-- =============================================================================

-- 1. CLAIM CACHE TABLE
-- Caches verification results by a hash of the normalized claim text.
-- If the exact same claim appears again within 7 days, we return the cached verdict
-- instead of making costly LLM and web search API calls.
CREATE TABLE IF NOT EXISTS claim_cache (
    -- Primary Key: SHA-256 hash of lowercase, stripped claim text
    claim_hash TEXT PRIMARY KEY,
    
    -- Original text of the factual claim (e.g. "Paris is the capital of France")
    claim_text TEXT NOT NULL,
    
    -- The computed verdict must be exactly one of these three values
    verdict TEXT NOT NULL CHECK(verdict IN ('CORRECT', 'NOT_SURE', 'WRONG')),
    
    -- Plain-language explanation for why this verdict was given
    reason TEXT NOT NULL,
    
    -- JSON array of source objects: [{"title": "...", "url": "..."}]
    sources_json TEXT NOT NULL,
    
    -- Short explanation of what seems to be true if the claim is contradicted
    correction TEXT,
    
    -- Timestamp when this claim was verified (used for 7-day TTL expiration)
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Index on created_at enables fast cleanup of entries older than 7 days
CREATE INDEX IF NOT EXISTS idx_claim_cache_created ON claim_cache(created_at);


-- 2. CHECK SESSIONS TABLE
-- Records metadata for each verification request run through Vouch.
CREATE TABLE IF NOT EXISTS check_sessions (
    -- Unique identifier for the user's check session (UUID4)
    id TEXT PRIMARY KEY,
    
    -- Total claims extracted from the user's input text
    total_claims INTEGER NOT NULL,
    
    -- Subset of claims that were factual and checkable (opinions/advice dropped)
    checkable_claims INTEGER NOT NULL,
    
    -- Summary counts of each verdict
    correct_count INTEGER NOT NULL DEFAULT 0,
    not_sure_count INTEGER NOT NULL DEFAULT 0,
    wrong_count INTEGER NOT NULL DEFAULT 0,
    
    -- Overall processing latency in milliseconds
    latency_ms INTEGER NOT NULL DEFAULT 0,
    
    -- Timestamp when the check was performed
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);


-- 3. FLAG FEEDBACK TABLE
-- Collects user responses to the "Was this flag correct? Yes / No" button.
-- Storing this data enables evaluating and tuning prompt accuracy over time.
CREATE TABLE IF NOT EXISTS flag_feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    
    -- Reference to the check session, if available
    session_id TEXT,
    
    -- The specific claim that was flagged to the user
    claim_text TEXT NOT NULL,
    
    -- The verdict Vouch gave ('NOT_SURE' or 'WRONG')
    assigned_verdict TEXT NOT NULL,
    
    -- 1 = Yes (user confirmed the flag was correct), 0 = No (user disagreed)
    user_agreed INTEGER NOT NULL CHECK(user_agreed IN (0, 1)),
    
    -- Timestamp when the user clicked the feedback button
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    
    FOREIGN KEY(session_id) REFERENCES check_sessions(id)
);
