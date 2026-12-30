const admin = require('firebase-admin');
const config = require('./config');

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_CACHE_ENTRIES = 500;
const MAX_SESSIONS = 200;
const MAX_FEEDBACK = 500;

let firestore = null;
let auth = null;
let isInitialized = false;

function initFirebase() {
  if (isInitialized) return { firestore, auth };

  try {
    if (config.FIREBASE_CLIENT_EMAIL && config.FIREBASE_PRIVATE_KEY) {
      admin.initializeApp({
        credential: admin.credential.cert({
          projectId: config.FIREBASE_PROJECT_ID,
          clientEmail: config.FIREBASE_CLIENT_EMAIL,
          privateKey: config.FIREBASE_PRIVATE_KEY
        })
      });
      firestore = admin.firestore();
      auth = admin.auth();
      isInitialized = true;
      console.log(' [Firebase] Initialized with Cloud Service Account credentials.');
    } else {
      isInitialized = true;
      console.log(' [Firebase] Running in Local Memory / Emulation mode (no credentials provided in .env).');
    }
  } catch (err) {
    console.warn(' [Firebase] Initialization failed, falling back to local storage:', err.message);
  }

  return { firestore, auth };
}

// In-memory fallback repository when cloud Firebase credentials aren't active
const memoryCache = new Map();
const memorySessions = [];
const memoryFeedback = [];

/**
 * Safely converts Firestore Timestamp, Date, ISO string, or epoch ms to epoch milliseconds.
 * Returns 0 if missing or invalid so expired/unknown entries fail the TTL check safely.
 */
function toMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') {
    const ms = value.toMillis();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : 0;
  }
  return 0;
}

function isFresh(createdAt, now = Date.now()) {
  const createdMs = toMillis(createdAt);
  if (createdMs <= 0) return false;
  return now - createdMs < CACHE_TTL_MS;
}

function setBoundedMap(map, key, value, maxSize) {
  if (map.has(key)) {
    map.delete(key);
  }
  map.set(key, value);
  while (map.size > maxSize) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
  }
}

function pushBoundedArray(arr, value, maxSize) {
  arr.push(value);
  if (arr.length > maxSize) {
    arr.splice(0, arr.length - maxSize);
  }
}

async function getCachedClaim(claimHash, now = Date.now()) {
  if (!claimHash || typeof claimHash !== 'string') return null;

  if (firestore) {
    try {
      const doc = await firestore.collection('claim_cache').doc(claimHash).get();
      if (doc && doc.exists) {
        const data = doc.data();
        if (data && isFresh(data.createdAt, now)) {
          return data;
        }
        return null;
      }
    } catch (e) {
      console.warn('Firestore cache read error:', e.message);
    }
  }

  const cached = memoryCache.get(claimHash);
  if (!cached) return null;
  if (!isFresh(cached.createdAt, now)) {
    memoryCache.delete(claimHash);
    return null;
  }
  return cached;
}

async function setCachedClaim(claimHash, claimData, createdAt = new Date()) {
  if (!claimHash || typeof claimHash !== 'string' || !claimData) return;

  const payload = {
    ...claimData,
    createdAt
  };
  if (firestore) {
    try {
      await firestore.collection('claim_cache').doc(claimHash).set(payload);
    } catch (e) {
      console.warn('Firestore cache write error:', e.message);
    }
  }
  setBoundedMap(memoryCache, claimHash, payload, MAX_CACHE_ENTRIES);
}

async function saveSession(sessionData) {
  if (!sessionData || !sessionData.id) return;

  const payload = {
    ...sessionData,
    createdAt: sessionData.createdAt || new Date()
  };
  if (firestore) {
    try {
      await firestore.collection('check_sessions').doc(sessionData.id).set(payload);
    } catch (e) {
      console.warn('Firestore session write error:', e.message);
    }
  }
  pushBoundedArray(memorySessions, payload, MAX_SESSIONS);
}

async function getRecentSessions(limit = 10) {
  const parsedLimit = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 100) : 10;

  if (firestore) {
    try {
      const snapshot = await firestore.collection('check_sessions')
        .orderBy('createdAt', 'desc')
        .limit(parsedLimit)
        .get();
      if (snapshot && Array.isArray(snapshot.docs)) {
        return snapshot.docs.map(doc => doc.data()).filter(Boolean);
      }
    } catch (e) {
      console.warn('Firestore session read error:', e.message);
    }
  }
  return memorySessions.slice(-parsedLimit).reverse();
}

async function saveFeedback(feedbackData) {
  if (!feedbackData) return;

  const payload = {
    ...feedbackData,
    createdAt: feedbackData.createdAt || new Date()
  };
  if (firestore) {
    try {
      await firestore.collection('feedback').add(payload);
    } catch (e) {
      console.warn('Firestore feedback write error:', e.message);
    }
  }
  pushBoundedArray(memoryFeedback, payload, MAX_FEEDBACK);
}

// Test helpers (never used by HTTP routes)
function _resetMemoryStore() {
  memoryCache.clear();
  memorySessions.length = 0;
  memoryFeedback.length = 0;
}

function _setTestClients(clients = {}) {
  firestore = clients.firestore !== undefined ? clients.firestore : null;
  auth = clients.auth !== undefined ? clients.auth : null;
  isInitialized = true;
}

function _getMemoryStats() {
  return {
    cacheSize: memoryCache.size,
    sessionsSize: memorySessions.length,
    feedbackSize: memoryFeedback.length
  };
}

module.exports = {
  CACHE_TTL_MS,
  MAX_CACHE_ENTRIES,
  MAX_SESSIONS,
  MAX_FEEDBACK,
  initFirebase,
  toMillis,
  isFresh,
  getCachedClaim,
  setCachedClaim,
  saveSession,
  getRecentSessions,
  saveFeedback,
  _resetMemoryStore,
  _setTestClients,
  _getMemoryStats
};
