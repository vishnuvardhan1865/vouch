const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const firebase = require('../src/firebase');
const { hashText } = require('../src/pipeline');

describe('Firebase / Cache & Fallback Edge Cases', () => {
  beforeEach(() => {
    firebase._resetMemoryStore();
    firebase._setTestClients({ firestore: null, auth: null });
  });

  it('normalizes claim text identically for SHA-256 cache hashing', () => {
    const h1 = hashText('Paris is the capital of France.');
    const h2 = hashText('  paris   is\tthe  capital of France.  ');
    const h3 = hashText('London is the capital of France.');
    assert.equal(h1, h2);
    assert.notEqual(h1, h3);
    assert.equal(h1.length, 64);
  });

  it('returns cached entry within 7-day TTL and expires entry after 7 days', async () => {
    const now = Date.now();
    await firebase.setCachedClaim('h1', { verdict: 'CORRECT', reason: 'ok' }, new Date(now - firebase.CACHE_TTL_MS + 5000));
    const hit = await firebase.getCachedClaim('h1', now);
    assert.equal(hit.verdict, 'CORRECT');

    await firebase.setCachedClaim('h2', { verdict: 'WRONG', reason: 'old' }, new Date(now - firebase.CACHE_TTL_MS - 1000));
    const miss = await firebase.getCachedClaim('h2', now);
    assert.equal(miss, null);
  });

  it('handles Firestore Timestamp, Date, ISO string, epoch ms, and invalid timestamps safely', () => {
    assert.equal(firebase.toMillis({ toMillis: () => 123456 }), 123456);
    assert.equal(firebase.toMillis(new Date('2026-01-01T00:00:00.000Z')), Date.parse('2026-01-01T00:00:00.000Z'));
    assert.equal(firebase.toMillis('2026-01-01T00:00:00.000Z'), Date.parse('2026-01-01T00:00:00.000Z'));
    assert.equal(firebase.toMillis(987654), 987654);
    assert.equal(firebase.toMillis(undefined), 0);
    assert.equal(firebase.toMillis('not-a-date'), 0);
    assert.equal(firebase.toMillis({ toMillis: () => NaN }), 0);
  });

  it('falls back to in-memory cache when Firestore read throws permission denied', async () => {
    await firebase.setCachedClaim('h_perm', { verdict: 'CORRECT', reason: 'mem' }, new Date());
    firebase._setTestClients({
      firestore: {
        collection: () => ({
          doc: () => ({
            get: async () => { throw new Error('PERMISSION_DENIED'); }
          })
        })
      }
    });
    const res = await firebase.getCachedClaim('h_perm');
    assert.equal(res.verdict, 'CORRECT');
  });

  it('does not throw when Firestore writes fail for cache, session, or feedback', async () => {
    firebase._setTestClients({
      firestore: {
        collection: () => ({
          doc: () => ({
            set: async () => { throw new Error('UNAVAILABLE'); },
            get: async () => ({ exists: false })
          }),
          add: async () => { throw new Error('UNAVAILABLE'); },
          orderBy: () => ({
            limit: () => ({
              get: async () => { throw new Error('INDEX_MISSING'); }
            })
          })
        })
      }
    });

    await firebase.setCachedClaim('h_w', { verdict: 'NOT_SURE', reason: 'x' });
    await firebase.saveSession({ id: 's1', input_text: 'test', total_claims: 1 });
    await firebase.saveFeedback({ claim_id: 'c1', is_correct: true });
    const recent = await firebase.getRecentSessions(5);
    assert.equal(recent.length, 1);
    assert.equal(recent[0].id, 's1');
  });

  it('bounds memory cache, sessions, and feedback to prevent memory leaks', async () => {
    for (let i = 0; i < firebase.MAX_CACHE_ENTRIES + 25; i++) {
      await firebase.setCachedClaim(`k${i}`, { verdict: 'CORRECT', reason: 'r' });
    }
    for (let i = 0; i < firebase.MAX_SESSIONS + 25; i++) {
      await firebase.saveSession({ id: `s${i}`, input_text: 'txt' });
    }
    for (let i = 0; i < firebase.MAX_FEEDBACK + 25; i++) {
      await firebase.saveFeedback({ claim_id: `c${i}`, is_correct: true });
    }
    const stats = firebase._getMemoryStats();
    assert.equal(stats.cacheSize, firebase.MAX_CACHE_ENTRIES);
    assert.equal(stats.sessionsSize, firebase.MAX_SESSIONS);
    assert.equal(stats.feedbackSize, firebase.MAX_FEEDBACK);
  });

  it('clamps getRecentSessions limit cleanly', async () => {
    for (let i = 0; i < 5; i++) {
      await firebase.saveSession({ id: `s${i}`, input_text: `t${i}` });
    }
    const one = await firebase.getRecentSessions(1);
    assert.equal(one.length, 1);
    assert.equal(one[0].id, 's4');

    const fallback = await firebase.getRecentSessions(NaN);
    assert.equal(fallback.length, 5);
  });

  it('handles Firestore expired document without leaking stale data', async () => {
    const oldMs = Date.now() - firebase.CACHE_TTL_MS - 10_000;
    firebase._setTestClients({
      firestore: {
        collection: () => ({
          doc: () => ({
            get: async () => ({
              exists: true,
              data: () => ({ verdict: 'CORRECT', createdAt: { toMillis: () => oldMs } })
            })
          })
        })
      }
    });
    const res = await firebase.getCachedClaim('stale_key');
    assert.equal(res, null);
  });
});
