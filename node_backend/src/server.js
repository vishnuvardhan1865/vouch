const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const path = require('path');
const { randomUUID } = require('crypto');

const defaultConfig = require('./config');
const defaultFirebase = require('./firebase');
const defaultPipeline = require('./pipeline');

const MAX_QUESTION_CHARS = 1000;
const MAX_COMMENT_CHARS = 1000;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateCheckPayload(body, maxInputChars = defaultConfig.MAX_INPUT_CHARS) {
  if (!isPlainObject(body)) {
    return { ok: false, status: 400, error: 'Request body must be a JSON object.' };
  }

  const { text, question = null, detector_enabled = true } = body;

  if (typeof text !== 'string') {
    return { ok: false, status: 400, error: 'Field "text" must be a string.' };
  }

  const trimmedText = text.trim();
  if (!trimmedText) {
    return { ok: false, status: 400, error: 'Field "text" cannot be empty.' };
  }

  if (text.length > maxInputChars) {
    return {
      ok: false,
      status: 400,
      error: `Input exceeds maximum limit of ${maxInputChars} characters.`
    };
  }

  let cleanQuestion = null;
  if (question !== null && question !== undefined) {
    if (typeof question !== 'string') {
      return { ok: false, status: 400, error: 'Field "question" must be a string or null.' };
    }
    if (question.length > MAX_QUESTION_CHARS) {
      return {
        ok: false,
        status: 400,
        error: `Field "question" exceeds maximum limit of ${MAX_QUESTION_CHARS} characters.`
      };
    }
    cleanQuestion = question.trim() || null;
  }

  if (typeof detector_enabled !== 'boolean') {
    return { ok: false, status: 400, error: 'Field "detector_enabled" must be a boolean.' };
  }

  return {
    ok: true,
    value: {
      text: trimmedText,
      question: cleanQuestion,
      detector_enabled
    }
  };
}

function validateFeedbackPayload(body) {
  if (!isPlainObject(body)) {
    return { ok: false, status: 400, error: 'Request body must be a JSON object.' };
  }

  // Support both React schema (is_correct) and legacy UI schema (user_agreed)
  const rawAgreed = body.is_correct !== undefined ? body.is_correct : body.user_agreed;
  if (typeof rawAgreed !== 'boolean') {
    return {
      ok: false,
      status: 400,
      error: 'Field "is_correct" (or "user_agreed") must be a boolean.'
    };
  }

  const sessionId = typeof body.session_id === 'string' ? body.session_id.trim().slice(0, 128) : null;
  const claimId = typeof body.claim_id === 'string' ? body.claim_id.trim().slice(0, 128) : null;
  const claimText = typeof body.claim_text === 'string' ? body.claim_text.trim().slice(0, 2000) : null;
  const assignedVerdict = typeof body.assigned_verdict === 'string'
    ? defaultPipeline.normalizeVerdict(body.assigned_verdict)
    : null;

  let userComment = null;
  if (body.user_comment !== undefined && body.user_comment !== null) {
    if (typeof body.user_comment !== 'string') {
      return { ok: false, status: 400, error: 'Field "user_comment" must be a string.' };
    }
    if (body.user_comment.length > MAX_COMMENT_CHARS) {
      return {
        ok: false,
        status: 400,
        error: `Field "user_comment" exceeds maximum limit of ${MAX_COMMENT_CHARS} characters.`
      };
    }
    userComment = body.user_comment.trim() || null;
  }

  return {
    ok: true,
    value: {
      session_id: sessionId,
      claim_id: claimId,
      claim_text: claimText,
      assigned_verdict: assignedVerdict,
      is_correct: rawAgreed,
      user_comment: userComment
    }
  };
}

function createApp(deps = {}) {
  const config = deps.config || defaultConfig;
  const extractClaims = deps.extractClaims || defaultPipeline.extractClaims;
  const verifySingleClaim = deps.verifySingleClaim || defaultPipeline.verifySingleClaim;
  const saveSession = deps.saveSession || defaultFirebase.saveSession;
  const getRecentSessions = deps.getRecentSessions || defaultFirebase.getRecentSessions;
  const saveFeedback = deps.saveFeedback || defaultFirebase.saveFeedback;
  const enableLogging = deps.enableLogging !== undefined ? deps.enableLogging : config.NODE_ENV !== 'test';
  const enableRateLimit = deps.enableRateLimit !== undefined ? deps.enableRateLimit : true;
  const rateLimitMax = deps.rateLimitMax || parseInt(process.env.RATE_LIMIT_MAX || '60', 10);
  const rateLimitWindowMs = deps.rateLimitWindowMs || 60 * 1000;

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers
  app.use(helmet({
    contentSecurityPolicy: false // Allows inline Babel/React scripts in react_dashboard
  }));

  // Dynamic CORS supporting same-origin requests and configured origins
  const allowedOrigins = new Set(Array.isArray(config.CORS_ORIGINS) ? config.CORS_ORIGINS : []);
  app.use(cors((req, callback) => {
    const origin = req.header('Origin');
    if (!origin) {
      return callback(null, { origin: true, credentials: true });
    }
    const host = req.header('Host');
    const sameOriginHttp = host ? `http://${host}` : '';
    const sameOriginHttps = host ? `https://${host}` : '';
    if (origin === sameOriginHttp || origin === sameOriginHttps || allowedOrigins.has(origin)) {
      return callback(null, { origin: true, credentials: true });
    }
    const err = new Error('Origin not allowed by CORS');
    err.status = 403;
    return callback(err);
  }));

  app.use(express.json({ limit: '2mb' }));
  if (enableLogging) {
    app.use(morgan('dev'));
  }

  // Rate limiter for mutating/expensive endpoints
  const apiLimiter = enableRateLimit
    ? rateLimit({
        windowMs: rateLimitWindowMs,
        max: rateLimitMax,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: 'Too many requests, please wait a moment and try again.' }
      })
    : (req, res, next) => next();

  // Static files (serves React dashboard & /static assets for root index.html)
  const frontendDir = path.join(__dirname, '../../frontend');
  app.use(express.static(frontendDir));
  app.use('/static', express.static(frontendDir));

  // Health Check Endpoint (never expose secrets)
  app.get('/health', (req, res) => {
    res.json({
      status: 'ok',
      app: 'Vouch AI Fact Checker',
      version: '2.0.0-enterprise',
      runtime: 'Node.js ' + process.version,
      search_provider: config.SEARCH_PROVIDER,
      mock_mode: Boolean(config.MOCK_MODE),
      timestamp: new Date().toISOString()
    });
  });
  app.all('/health', (req, res) => {
    res.status(405).json({ error: `Method ${req.method} not allowed on /health.` });
  });

  // SSE Streaming Verification Handler (mounted at both /check and /api/check)
  const handleCheck = async (req, res) => {
    const validation = validateCheckPayload(req.body, config.MAX_INPUT_CHARS);
    if (!validation.ok) {
      return res.status(validation.status).json({ error: validation.error, detail: validation.error });
    }

    const { text, question } = validation.value;

    // Setup Server-Sent Events headers
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let clientClosed = false;
    const markClosed = () => { clientClosed = true; };
    req.on('close', markClosed);
    res.on('close', markClosed);

    const canWrite = () => !clientClosed && !res.writableEnded && !res.destroyed;

    const sendEvent = (event, data) => {
      if (!canWrite()) return false;
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        return true;
      } catch {
        clientClosed = true;
        return false;
      }
    };

    const endStream = () => {
      if (!res.writableEnded && !res.destroyed) {
        try {
          res.end();
        } catch {
          // Ignore close races
        }
      }
    };

    const sessionId = randomUUID();
    const startTime = Date.now();

    try {
      // Stage 1: Extract atomic factual claims
      const extracted = await extractClaims(text, question);
      const claims = Array.isArray(extracted) ? extracted : [];

      if (!canWrite()) return;

      sendEvent('start', {
        total_claims: claims.length,
        checkable: claims.length,
        session_id: sessionId
      });

      sendEvent('claims_extracted', {
        total: claims.length,
        claims: claims.map(c => ({
          id: c.id,
          claim_text: c.claim_text,
          importance: c.importance,
          original_sentence: c.original_sentence || c.sentence || c.claim_text,
          sentence: c.sentence || c.original_sentence || c.claim_text
        }))
      });

      const results = [];

      // Stage 2: Verify each claim sequentially with streaming progress
      for (let i = 0; i < claims.length; i++) {
        if (!canWrite()) break;
        const claim = claims[i];

        sendEvent('checking_claim', {
          claim_id: claim.id,
          claim_text: claim.claim_text
        });

        const sendStep = (id, stepText) => {
          sendEvent('claim_step', { claim_id: id, step: stepText });
        };

        let result;
        try {
          result = await verifySingleClaim(claim, sendStep);
        } catch (claimErr) {
          console.warn('Single claim verification failed:', claim?.id, claimErr.message);
          const fallbackSentence = claim.original_sentence || claim.sentence || claim.claim_text;
          result = {
            id: claim.id || `c${i + 1}`,
            claim_text: claim.claim_text,
            original_sentence: fallbackSentence,
            sentence: fallbackSentence,
            importance: claim.importance || 'medium',
            verdict: 'NOT_SURE',
            reason: 'Could not verify this claim due to a temporary error.',
            sources: [],
            correction: null,
            is_cached: false,
            steps: ['Verification encountered an error']
          };
        }

        if (!canWrite()) break;

        // Normalize sentence/original_sentence contract for both UIs
        const normalizedSentence = result.sentence || result.original_sentence || claim.original_sentence || claim.claim_text;
        result = {
          ...result,
          sentence: normalizedSentence,
          original_sentence: normalizedSentence,
          verdict: defaultPipeline.normalizeVerdict(result.verdict)
        };

        results.push(result);
        sendEvent('claim_result', result);

        const completed = i + 1;
        const percentage = claims.length > 0 ? Math.round((completed / claims.length) * 100) : 100;
        sendEvent('progress', {
          current: completed,
          total: claims.length,
          percentage
        });
      }

      if (!canWrite()) return;

      // Stage 3: Aggregate and persist session (best-effort)
      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      const summary = {
        session_id: sessionId,
        total_claims: claims.length,
        correct: results.filter(r => r.verdict === 'CORRECT').length,
        wrong: results.filter(r => r.verdict === 'WRONG').length,
        not_sure: results.filter(r => r.verdict === 'NOT_SURE').length,
        duration_seconds: parseFloat(duration)
      };

      try {
        await saveSession({
          id: sessionId,
          input_text: text,
          question,
          ...summary,
          results
        });
      } catch (dbErr) {
        console.warn('Session persistence failed (non-fatal):', dbErr.message);
      }

      sendEvent('done', summary);
      endStream();
    } catch (error) {
      console.error('Check pipeline error:', error.message);
      sendEvent('error', {
        message: config.NODE_ENV === 'production'
          ? 'Could not complete verification right now. Please try again.'
          : (error.message || 'Verification failed.')
      });
      endStream();
    }
  };

  app.post('/check', apiLimiter, handleCheck);
  app.post('/api/check', apiLimiter, handleCheck);
  app.all(['/check', '/api/check'], (req, res) => {
    res.status(405).json({ error: `Method ${req.method} not allowed. Use POST.` });
  });

  // Feedback Endpoint (mounted at both /feedback and /api/feedback)
  const handleFeedback = async (req, res) => {
    const validation = validateFeedbackPayload(req.body);
    if (!validation.ok) {
      return res.status(validation.status).json({ error: validation.error });
    }
    try {
      await saveFeedback({
        ...validation.value,
        timestamp: new Date()
      });
      res.json({ status: 'success', message: 'Feedback logged successfully.' });
    } catch (err) {
      console.warn('Feedback write error:', err.message);
      res.status(500).json({ error: 'Could not save feedback right now.' });
    }
  };

  app.post('/feedback', apiLimiter, handleFeedback);
  app.post('/api/feedback', apiLimiter, handleFeedback);
  app.all(['/feedback', '/api/feedback'], (req, res) => {
    res.status(405).json({ error: `Method ${req.method} not allowed. Use POST.` });
  });

  // Analytics / Recent History Endpoint
  app.get('/api/history', async (req, res) => {
    try {
      const requestedLimit = req.query.limit !== undefined ? parseInt(String(req.query.limit), 10) : 10;
      const limit = Number.isInteger(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 100) : 10;
      const sessions = await getRecentSessions(limit);
      res.json({ sessions: Array.isArray(sessions) ? sessions : [] });
    } catch (err) {
      console.warn('History read error:', err.message);
      res.status(500).json({ error: 'Could not load session history.' });
    }
  });
  app.all('/api/history', (req, res) => {
    res.status(405).json({ error: `Method ${req.method} not allowed. Use GET.` });
  });

  // Unknown API routes return JSON 404 (never HTML)
  app.all('/api/*', (req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Root fallback to frontend SPA for non-API GET routes
  app.get('*', (req, res) => {
    res.sendFile(path.join(frontendDir, 'index.html'));
  });

  // Central JSON Error Handler (malformed JSON, oversized payload, CORS error, unexpected errors)
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);

    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON payload.' });
    }
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request payload is too large (max 2MB).' });
    }
    if (err.status === 403) {
      return res.status(403).json({ error: 'Origin not allowed by CORS policy.' });
    }

    const status = Number.isInteger(err.status) ? err.status : 500;
    const message = config.NODE_ENV === 'production' && status >= 500
      ? 'Internal server error.'
      : (err.message || 'Internal server error.');
    res.status(status).json({ error: message });
  });

  return app;
}

// Initialize Firebase Cloud services on direct module load
if (require.main === module) {
  defaultFirebase.initFirebase();
}

const app = createApp();

// Start Server
if (require.main === module) {
  app.listen(defaultConfig.PORT, '0.0.0.0', () => {
    console.log('=======================================================');
    console.log(`  Vouch Fact Checker Backend running on port ${defaultConfig.PORT}`);
    console.log(`  Health Check: http://localhost:${defaultConfig.PORT}/health`);
    console.log(`  Environment:  ${defaultConfig.NODE_ENV}`);
    console.log(`  Mock Mode:    ${defaultConfig.MOCK_MODE}`);
    console.log('=======================================================');
  });
}

module.exports = app;
module.exports.app = app;
module.exports.createApp = createApp;
module.exports.validateCheckPayload = validateCheckPayload;
module.exports.validateFeedbackPayload = validateFeedbackPayload;
