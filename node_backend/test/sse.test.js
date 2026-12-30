const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, httpRequest, parseSseText } = require('./helpers');

describe('SSE Streaming, Contract Parity & Network Resilience', () => {
  it('sets SSE proxy-safe headers and streams full contract for both frontends on /check and /api/check', async () => {
    const srv = await startServer({
      extractClaims: async () => [
        { id: 'c1', claim_text: 'Paris is in France.', original_sentence: 'Paris is in France.', importance: 'high' },
        { id: 'c2', claim_text: 'Apollo 12 was launched in 1975.', original_sentence: 'Apollo 12 was launched in 1975.', importance: 'medium' }
      ],
      verifySingleClaim: async (claim, sendStep) => {
        sendStep(claim.id, 'Checking evidence...');
        return {
          id: claim.id,
          claim_text: claim.claim_text,
          original_sentence: claim.original_sentence,
          importance: claim.importance,
          verdict: claim.id === 'c2' ? 'WRONG' : 'CORRECT',
          reason: 'Checked',
          sources: [],
          correction: claim.id === 'c2' ? 'Apollo 12 launched in 1969.' : null,
          is_cached: false,
          steps: []
        };
      },
      saveSession: async () => {}
    });

    try {
      for (const endpoint of ['/check', '/api/check']) {
        const res = await httpRequest(srv.baseUrl, endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          body: JSON.stringify({ text: 'Paris is in France. Apollo 12 was launched in 1975.' })
        });
        assert.equal(res.status, 200);
        assert.match(res.headers['content-type'], /text\/event-stream/);
        assert.match(res.headers['cache-control'], /no-cache/);
        assert.equal(res.headers['x-accel-buffering'], 'no');

        const events = parseSseText(res.body);
        const start = events.find(e => e.event === 'start');
        assert.equal(start.data.total_claims, 2);
        assert.equal(start.data.checkable, 2);
        assert.ok(start.data.session_id);

        const results = events.filter(e => e.event === 'claim_result');
        assert.equal(results.length, 2);
        assert.equal(results[0].data.sentence, results[0].data.original_sentence);

        const progress = events.filter(e => e.event === 'progress');
        assert.equal(progress.length, 2);
        assert.equal(progress[0].data.percentage, 50);
        assert.equal(progress[1].data.percentage, 100);

        const done = events.find(e => e.event === 'done');
        assert.equal(done.data.correct, 1);
        assert.equal(done.data.wrong, 1);
        assert.equal(done.data.not_sure, 0);
      }
    } finally {
      await srv.close();
    }
  });

  it('completes cleanly with 0 checkable claims (opinions only)', async () => {
    const srv = await startServer({
      extractClaims: async () => [],
      saveSession: async () => {}
    });
    try {
      const res = await httpRequest(srv.baseUrl, '/api/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'I think pizza tastes great.' })
      });
      const events = parseSseText(res.body);
      const start = events.find(e => e.event === 'start');
      const done = events.find(e => e.event === 'done');
      assert.equal(start.data.checkable, 0);
      assert.equal(done.data.total_claims, 0);
      assert.equal(done.data.wrong, 0);
    } finally {
      await srv.close();
    }
  });

  it('survives partial failure: claim 2 throws, claims 1 and 3 still finish', async () => {
    const srv = await startServer({
      extractClaims: async () => [
        { id: 'c1', claim_text: 'Claim one text.', original_sentence: 'Claim one text.', importance: 'high' },
        { id: 'c2', claim_text: 'Claim two text.', original_sentence: 'Claim two text.', importance: 'medium' },
        { id: 'c3', claim_text: 'Claim three text.', original_sentence: 'Claim three text.', importance: 'low' }
      ],
      verifySingleClaim: async (claim) => {
        if (claim.id === 'c2') throw new Error('Simulated timeout');
        return {
          id: claim.id,
          claim_text: claim.claim_text,
          original_sentence: claim.original_sentence,
          importance: claim.importance,
          verdict: 'CORRECT',
          reason: 'ok',
          sources: [],
          correction: null,
          is_cached: false,
          steps: []
        };
      },
      saveSession: async () => {}
    });
    try {
      const res = await httpRequest(srv.baseUrl, '/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Three test claims for partial failure.' })
      });
      const events = parseSseText(res.body);
      const results = events.filter(e => e.event === 'claim_result');
      assert.equal(results.length, 3);
      assert.equal(results[0].data.verdict, 'CORRECT');
      assert.equal(results[1].data.verdict, 'NOT_SURE');
      assert.equal(results[2].data.verdict, 'CORRECT');
      assert.ok(events.find(e => e.event === 'done'));
    } finally {
      await srv.close();
    }
  });

  it('emits sanitized SSE error event if claim extraction crashes in production', async () => {
    const srv = await startServer({
      config: { NODE_ENV: 'production', MAX_INPUT_CHARS: 6000, CORS_ORIGINS: [] },
      extractClaims: async () => { throw new Error('LEAKED_INTERNAL_DETAILS'); }
    });
    try {
      const res = await httpRequest(srv.baseUrl, '/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Some verifiable claim sentence.' })
      });
      const events = parseSseText(res.body);
      const errEvent = events.find(e => e.event === 'error');
      assert.ok(errEvent);
      assert.ok(!errEvent.data.message.includes('LEAKED_INTERNAL_DETAILS'));
    } finally {
      await srv.close();
    }
  });

  it('handles abrupt client disconnect mid-stream without crashing server', async () => {
    let secondClaimStarted = false;
    const srv = await startServer({
      extractClaims: async () => [
        { id: 'c1', claim_text: 'First claim.', original_sentence: 'First claim.', importance: 'high' },
        { id: 'c2', claim_text: 'Second claim.', original_sentence: 'Second claim.', importance: 'medium' }
      ],
      verifySingleClaim: async (claim) => {
        if (claim.id === 'c2') secondClaimStarted = true;
        await new Promise(r => setTimeout(r, 80));
        return {
          id: claim.id,
          claim_text: claim.claim_text,
          original_sentence: claim.original_sentence,
          importance: claim.importance,
          verdict: 'CORRECT',
          reason: 'ok',
          sources: [],
          correction: null,
          is_cached: false,
          steps: []
        };
      },
      saveSession: async () => {}
    });

    try {
      await new Promise((resolve) => {
        const payload = JSON.stringify({ text: 'First claim. Second claim.' });
        const req = http.request({
          hostname: '127.0.0.1',
          port: srv.port,
          path: '/check',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload)
          }
        }, (res) => {
          res.once('data', () => {
            req.destroy();
            resolve();
          });
        });
        req.on('error', () => resolve());
        req.write(payload);
        req.end();
      });

      await new Promise(r => setTimeout(r, 150));
      const health = await httpRequest(srv.baseUrl, '/health');
      assert.equal(health.status, 200);
      assert.equal(secondClaimStarted, false);
    } finally {
      await srv.close();
    }
  });

  it('parses split multi-byte UTF-8 and concatenated SSE chunks accurately', () => {
    const raw =
      'event: claim_result\ndata: {"id":"c1","claim_text":"東京 🚀"}\n\n' +
      'event: done\ndata: {"total_claims":1}\n\n';
    const events = parseSseText(raw);
    assert.equal(events.length, 2);
    assert.equal(events[0].data.claim_text, '東京 🚀');
    assert.equal(events[1].data.total_claims, 1);
  });
});
