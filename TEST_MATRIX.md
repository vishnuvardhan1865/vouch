# Vouch — End-to-End Edge-Case Test Matrix

Maps every functional, security, network/SSE, caching, and UI edge case to its automated test in `node_backend/test/` or manual browser check.

## Automated Tests (`cd node_backend && npm test`)

| ID | Category | Edge Case | Covered By |
| :--- | :--- | :--- | :--- |
| F-01 | Functional | Empty, whitespace-only, fragment (`<10` chars) input | `pipeline.test.js`, `api.test.js` |
| F-02 | Functional | Opinions, greetings, advice, predictions filtered out | `pipeline.test.js`, `sse.test.js` |
| F-03 | Functional | Unicode, emojis, RTL text handled safely | `pipeline.test.js`, `sse.test.js` |
| F-04 | Functional | Unexpected LLM verdict normalized to `NOT_SURE` | `pipeline.test.js` |
| F-05 | Functional | Markdown-fenced, empty, and truncated Gemini JSON | `pipeline.test.js` |
| F-06 | Functional | Built-in Error Sample detection in mock mode | `pipeline.test.js` |
| F-07 | Functional | Exact length boundaries (`6000` ok, `6001` → `400`) | `api.test.js` |
| F-08 | Functional | Optional `question` type & `1000`-char limit | `api.test.js` |
| S-01 | Security | Malformed JSON (`400`) and >2 MB payload (`413`) | `api.test.js` |
| S-02 | Security | Wrong HTTP methods (`405`) & unknown `/api/*` (`404`) | `api.test.js` |
| S-03 | Security | Prompt injection inside claim text | `pipeline.test.js` |
| S-04 | Security | `javascript:` / `data:` URL XSS stripping | `pipeline.test.js` |
| S-05 | Security | Helmet headers, no `X-Powered-By`, CORS allow/block | `api.test.js` |
| S-06 | Security | No API key / stack trace leakage in `production` | `api.test.js`, `sse.test.js` |
| S-07 | Security | Rate limiter returns HTTP `429` JSON | `api.test.js` |
| S-08 | Security | Feedback validation for both React & legacy schemas | `api.test.js` |
| N-01 | Network/SSE | Proxy-safe SSE headers (`X-Accel-Buffering: no`) | `sse.test.js` |
| N-02 | Network/SSE | Both `/check` & `/api/check` contract parity | `sse.test.js` |
| N-03 | Network/SSE | Partial claim failure resilience (1 fails, others finish) | `sse.test.js` |
| N-04 | Network/SSE | Client disconnect mid-stream (no crash) | `sse.test.js` |
| N-05 | Network/SSE | Multi-byte UTF-8 & concatenated SSE event parsing | `sse.test.js` |
| N-06 | Network/SSE | Gemini `429`, `401`, `500`, empty, timeout, `ECONNRESET` | `pipeline.test.js` |
| N-07 | Network/SSE | DuckDuckGo `503`, timeout, CAPTCHA, malformed `uddg=` | `pipeline.test.js` |
| N-08 | Network/SSE | Tavily `429`, malformed JSON, empty results, timeout | `pipeline.test.js` |
| N-09 | Network/SSE | `GET /api/history` DB failure returns `500` JSON | `api.test.js` |
| C-01 | Cache/DB | SHA-256 normalization (case, spaces, tabs) | `firebase.test.js` |
| C-02 | Cache/DB | 7-day TTL hit vs expiry (memory & Firestore) | `firebase.test.js` |
| C-03 | Cache/DB | Timestamp formats (`toMillis`, `Date`, ISO, epoch, invalid) | `firebase.test.js` |
| C-04 | Cache/DB | Firestore read/write failure fallback (non-fatal) | `firebase.test.js` |
| C-05 | Cache/DB | Bounded memory eviction (`cache`, `sessions`, `feedback`) | `firebase.test.js` |
| C-06 | Cache/DB | `MOCK_MODE=false` with missing `GEMINI_API_KEY` | `pipeline.test.js` |
| D-01 | Deploy/Static | `/`, `/static/style.css`, `/static/app.js`, `/react_dashboard/index.html` MIME & `200` | `api.test.js` |

## Manual Browser & Production Checks (After Render Deploy)

| ID | Check | Steps | Expected Result |
| :--- | :--- | :--- | :--- |
| M-01 | Render Cold Start | Wait 15+ min idle, open `/react_dashboard/index.html` | Page wakes up in ~30–50s, `/health` returns `200` |
| M-02 | Offline Mode | DevTools → Network → **Offline**, click **Check text** | Inline error banner shown (`role="alert"`), button re-enabled, zero `alert()` popups |
| M-03 | Slow 3G Streaming | DevTools → Network → **Slow 3G**, run Error Sample | Progress bar updates smoothly per SSE event, finishes cleanly |
| M-04 | Clear Mid-Stream | Click **Check text**, immediately click **Clear** | Active fetch aborted cleanly, no stale highlights/drawer pop up |
| M-05 | Reopen Issues | After flagging errors, close drawer → click **View issues (N)** | Drawer reopens with **0** extra network requests in DevTools |
| M-06 | Keyboard A11y | Open issues drawer → press `Escape` | Drawer closes cleanly |
| M-07 | Filter Empty State | React Dashboard → click `WRONG` filter on All-Correct result | Shows `No claims match filter "WRONG".` |
| M-08 | Tab Persistence | React Dashboard → verify claims → switch tabs → switch back | Claim cards remain intact; History tab refreshes |
