const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const path = require('path');
const { randomUUID } = require('crypto');

const config = require('./config');
const { initFirebase, saveSession, getRecentSessions, saveFeedback } = require('./firebase');
const { extractClaims, verifySingleClaim } = require('./pipeline');

// Initialize Firebase Cloud services
initFirebase();

const app = express();

// Security and Logging Middlewares
app.use(helmet({
  contentSecurityPolicy: false // Allows inline scripts for React SPA bundles
}));
app.use(cors({
  origin: config.CORS_ORIGINS,
  credentials: true
}));
app.use(express.json({ limit: '2mb' }));
app.use(morgan('dev'));

// Static files (Serves React Frontend and /static assets for root index.html)
app.use(express.static(path.join(__dirname, '../../frontend')));
app.use('/static', express.static(path.join(__dirname, '../../frontend')));

// Health Check Endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    app: 'Vouch AI Fact Checker',
    version: '2.0.0-enterprise',
    runtime: 'Node.js ' + process.version,
    search_provider: config.SEARCH_PROVIDER,
    mock_mode: config.MOCK_MODE,
    timestamp: new Date().toISOString()
  });
});

// SSE Streaming Verification Endpoint
app.post('/check', async (req, res) => {
  const { text, question = '', detector_enabled = true } = req.body || {};

  if (!text || typeof text !== 'string') {
    return res.status(400).json({ error: 'Field "text" is required.' });
  }

  if (text.length > config.MAX_INPUT_CHARS) {
    return res.status(400).json({
      error: `Input exceeds maximum limit of ${config.MAX_INPUT_CHARS} characters.`
    });
  }

  // Setup Server-Sent Events headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const sendEvent = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const sessionId = randomUUID();
  const startTime = Date.now();

  try {
    // Stage 1: Extract claims
    sendEvent('start', { total_claims: 0, session_id: sessionId });
    const claims = await extractClaims(text, question);

    sendEvent('claims_extracted', {
      total: claims.length,
      claims: claims.map(c => ({
        id: c.id,
        claim_text: c.claim_text,
        importance: c.importance,
        original_sentence: c.original_sentence
      }))
    });

    const results = [];

    // Stage 2: Verify each claim in sequence with streaming progress
    for (const claim of claims) {
      sendEvent('checking_claim', {
        claim_id: claim.id,
        claim_text: claim.claim_text
      });

      const sendStep = (id, stepText) => {
        sendEvent('claim_step', { claim_id: id, step: stepText });
      };

      const result = await verifySingleClaim(claim, sendStep);
      results.push(result);

      sendEvent('claim_result', result);
    }

    // Stage 3: Aggregation and Session persistence
    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    const summary = {
      session_id: sessionId,
      total_claims: claims.length,
      correct: results.filter(r => r.verdict === 'CORRECT').length,
      wrong: results.filter(r => r.verdict === 'WRONG').length,
      not_sure: results.filter(r => r.verdict === 'NOT_SURE').length,
      duration_seconds: parseFloat(duration)
    };

    // Save session in Firebase / DB
    await saveSession({
      id: sessionId,
      input_text: text,
      question,
      ...summary,
      results
    });

    sendEvent('done', summary);
    res.end();
  } catch (error) {
    console.error('Check pipeline error:', error);
    sendEvent('error', { message: error.message || 'Verification failed.' });
    res.end();
  }
});

// Feedback Endpoint
app.post('/feedback', async (req, res) => {
  const { session_id, claim_id, is_correct, user_comment } = req.body || {};
  await saveFeedback({
    session_id,
    claim_id,
    is_correct,
    user_comment,
    timestamp: new Date()
  });
  res.json({ status: 'success', message: 'Feedback logged to Firebase successfully.' });
});

// Analytics / Recent History Endpoint
app.get('/api/history', async (req, res) => {
  const sessions = await getRecentSessions(10);
  res.json({ sessions });
});

// Root fallback to frontend
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../../frontend/index.html'));
});

// Start Server
if (require.main === module) {
  app.listen(config.PORT, '0.0.0.0', () => {
    console.log(`=======================================================`);
    console.log(`  Vouch Fact Checker Backend running on port ${config.PORT}`);
    console.log(`  Health Check: http://localhost:${config.PORT}/health`);
    console.log(`  Environment:  ${config.NODE_ENV}`);
    console.log(`  Database:     Cloud Firestore / Firebase Active`);
    console.log(`=======================================================`);
  });
}

module.exports = app;
