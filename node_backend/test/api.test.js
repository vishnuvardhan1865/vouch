const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, httpRequest } = require('./helpers');

describe('API Validation, Security, Routing & Error Edge Cases', () => {
  it('GET /health returns 200 JSON without exposing secrets or X-Powered-By', async () => {
    const srv = await startServer({
      config: {
        NODE_ENV: 'production',
        SEARCH_PROVIDER: 'duckduckgo',
        MOCK_MODE: false,
        GEMINI_API_KEY: 'SUPER_SECRET_KEY_123',
        TAVILY_API_KEY: 'TAVILY_SECRET_456',
        FIREBASE_PRIVATE_KEY: 'PRIVATE_KEY_789',
        MAX_INPUT_CHARS: 6000,
        CORS_ORIGINS: ['http://localhost:8000']
      }
    });
    try {
      const res = await httpRequest(srv.baseUrl, '/health');
      assert.equal(res.status, 200);
      assert.equal(res.json.status, 'ok');
      assert.equal(res.headers['x-powered-by'], undefined);
      assert.ok(res.headers['x-content-type-options']);
      assert.ok(!res.body.includes('SUPER_SECRET_KEY_123'));
      assert.ok(!res.body.includes('TAVILY_SECRET_456'));
      assert.ok(!res.body.includes('PRIVATE_KEY_789'));
    } finally {
      await srv.close();
    }
  });

  it('serves /, /static/style.css, /static/app.js, and /react_dashboard/index.html with correct status and MIME', async () => {
    const srv = await startServer();
    try {
      const root = await httpRequest(srv.baseUrl, '/');
      assert.equal(root.status, 200);
      assert.match(root.headers['content-type'], /text\/html/);

      const css = await httpRequest(srv.baseUrl, '/static/style.css');
      assert.equal(css.status, 200);
      assert.match(css.headers['content-type'], /text\/css/);

      const js = await httpRequest(srv.baseUrl, '/static/app.js');
      assert.equal(js.status, 200);
      assert.match(js.headers['content-type'], /javascript/);

      const reactPage = await httpRequest(srv.baseUrl, '/react_dashboard/index.html');
      assert.equal(reactPage.status, 200);
      assert.match(reactPage.headers['content-type'], /text\/html/);
    } finally {
      await srv.close();
    }
  });

  it('returns JSON 404 for unknown /api/* routes instead of HTML', async () => {
    const srv = await startServer();
    try {
      const res = await httpRequest(srv.baseUrl, '/api/nonexistent');
      assert.equal(res.status, 404);
      assert.match(res.headers['content-type'], /application\/json/);
      assert.ok(res.json.error);
    } finally {
      await srv.close();
    }
  });

  it('returns 405 JSON for wrong HTTP methods on API endpoints', async () => {
    const srv = await startServer();
    try {
      assert.equal((await httpRequest(srv.baseUrl, '/check', { method: 'GET' })).status, 405);
      assert.equal((await httpRequest(srv.baseUrl, '/api/check', { method: 'GET' })).status, 405);
      assert.equal((await httpRequest(srv.baseUrl, '/health', { method: 'DELETE' })).status, 405);
      assert.equal((await httpRequest(srv.baseUrl, '/feedback', { method: 'PUT' })).status, 405);
      assert.equal((await httpRequest(srv.baseUrl, '/api/history', { method: 'POST' })).status, 405);
    } finally {
      await srv.close();
    }
  });

  it('rejects malformed JSON with 400 and >2MB payload with 413', async () => {
    const srv = await startServer();
    try {
      const badJson = await httpRequest(srv.baseUrl, '/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json'
      });
      assert.equal(badJson.status, 400);
      assert.equal(badJson.json.error, 'Invalid JSON payload.');

      const hugeBody = JSON.stringify({ text: 'a'.repeat(2.2 * 1024 * 1024) });
      const tooLarge = await httpRequest(srv.baseUrl, '/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: hugeBody
      });
      assert.equal(tooLarge.status, 413);
    } finally {
      await srv.close();
    }
  });

  it('validates /check payload boundaries (empty, whitespace, types, 6000 vs 6001 chars, question limit)', async () => {
    const srv = await startServer({
      extractClaims: async () => [],
      saveSession: async () => {}
    });
    const postCheck = (payload) => httpRequest(srv.baseUrl, '/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    try {
      assert.equal((await postCheck({})).status, 400);
      assert.equal((await postCheck({ text: '' })).status, 400);
      assert.equal((await postCheck({ text: '   \n\t  ' })).status, 400);
      assert.equal((await postCheck({ text: 123 })).status, 400);
      assert.equal((await postCheck({ text: ['array'] })).status, 400);
      assert.equal((await postCheck([])).status, 400);
      assert.equal((await postCheck({ text: 'Valid sentence here.', detector_enabled: 'yes' })).status, 400);
      assert.equal((await postCheck({ text: 'Valid sentence here.', question: 42 })).status, 400);
      assert.equal((await postCheck({ text: 'Valid sentence here.', question: 'q'.repeat(1001) })).status, 400);
      assert.equal((await postCheck({ text: 'a'.repeat(6001) })).status, 400);

      const exactMax = await postCheck({ text: 'a'.repeat(6000) });
      assert.equal(exactMax.status, 200);
    } finally {
      await srv.close();
    }
  });

  it('validates /feedback and /api/feedback for both React and legacy UI schemas', async () => {
    const saved = [];
    const srv = await startServer({ saveFeedback: async (f) => saved.push(f) });
    const postFb = (path, payload) => httpRequest(srv.baseUrl, path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    try {
      assert.equal((await postFb('/feedback', {})).status, 400);
      assert.equal((await postFb('/feedback', { is_correct: 'yes' })).status, 400);
      assert.equal((await postFb('/feedback', { is_correct: true, user_comment: 'c'.repeat(1001) })).status, 400);

      const reactOk = await postFb('/feedback', { session_id: 's1', claim_id: 'c1', is_correct: false, user_comment: 'wrong flag' });
      assert.equal(reactOk.status, 200);

      const legacyOk = await postFb('/api/feedback', { session_id: 's1', claim_text: 'Paris', assigned_verdict: 'WRONG', user_agreed: true });
      assert.equal(legacyOk.status, 200);
      assert.equal(saved.length, 2);
      assert.equal(saved[0].is_correct, false);
      assert.equal(saved[1].is_correct, true);
    } finally {
      await srv.close();
    }
  });

  it('handles GET /api/history failures cleanly without leaking stack traces', async () => {
    const srv = await startServer({
      config: { NODE_ENV: 'production', MAX_INPUT_CHARS: 6000, CORS_ORIGINS: [] },
      getRecentSessions: async () => { throw new Error('SECRET_DB_STACK'); }
    });
    try {
      const res = await httpRequest(srv.baseUrl, '/api/history');
      assert.equal(res.status, 500);
      assert.ok(!res.body.includes('SECRET_DB_STACK'));
    } finally {
      await srv.close();
    }
  });

  it('blocks unauthorized CORS origin with 403 JSON and allows same-origin', async () => {
    const srv = await startServer({
      config: { NODE_ENV: 'test', MAX_INPUT_CHARS: 6000, CORS_ORIGINS: ['https://allowed.example'] }
    });
    try {
      const blocked = await httpRequest(srv.baseUrl, '/health', {
        headers: { Origin: 'https://evil.example' }
      });
      assert.equal(blocked.status, 403);
      assert.match(blocked.json.error, /CORS/i);

      const allowed = await httpRequest(srv.baseUrl, '/health', {
        headers: { Origin: 'https://allowed.example' }
      });
      assert.equal(allowed.status, 200);

      const sameOrigin = await httpRequest(srv.baseUrl, '/health', {
        headers: { Origin: srv.baseUrl }
      });
      assert.equal(sameOrigin.status, 200);
    } finally {
      await srv.close();
    }
  });

  it('enforces rate limiting with HTTP 429 JSON response on burst requests', async () => {
    const srv = await startServer({
      enableRateLimit: true,
      rateLimitMax: 2,
      rateLimitWindowMs: 60_000,
      saveFeedback: async () => {}
    });
    const post = () => httpRequest(srv.baseUrl, '/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_correct: true })
    });
    try {
      assert.equal((await post()).status, 200);
      assert.equal((await post()).status, 200);
      const third = await post();
      assert.equal(third.status, 429);
      assert.ok(third.json.error);
    } finally {
      await srv.close();
    }
  });
});
