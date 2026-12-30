const admin = require('firebase-admin');
const config = require('./config');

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

async function getCachedClaim(claimHash) {
  if (firestore) {
    try {
      const doc = await firestore.collection('claim_cache').doc(claimHash).get();
      if (doc.exists) {
        const data = doc.data();
        // 7-day TTL check
        if (Date.now() - (data.createdAt?.toMillis() || 0) < 7 * 24 * 60 * 60 * 1000) {
          return data;
        }
      }
    } catch (e) {
      console.warn('Firestore cache read error:', e.message);
    }
  }
  return memoryCache.get(claimHash) || null;
}

async function setCachedClaim(claimHash, claimData) {
  const payload = {
    ...claimData,
    createdAt: new Date()
  };
  if (firestore) {
    try {
      await firestore.collection('claim_cache').doc(claimHash).set(payload);
    } catch (e) {
      console.warn('Firestore cache write error:', e.message);
    }
  }
  memoryCache.set(claimHash, payload);
}

async function saveSession(sessionData) {
  const payload = {
    ...sessionData,
    createdAt: new Date()
  };
  if (firestore) {
    try {
      await firestore.collection('check_sessions').doc(sessionData.id).set(payload);
    } catch (e) {
      console.warn('Firestore session write error:', e.message);
    }
  }
  memorySessions.push(payload);
}

async function getRecentSessions(limit = 10) {
  if (firestore) {
    try {
      const snapshot = await firestore.collection('check_sessions')
        .orderBy('createdAt', 'desc')
        .limit(limit)
        .get();
      return snapshot.docs.map(doc => doc.data());
    } catch (e) {
      console.warn('Firestore session read error:', e.message);
    }
  }
  return memorySessions.slice(-limit).reverse();
}

async function saveFeedback(feedbackData) {
  const payload = {
    ...feedbackData,
    createdAt: new Date()
  };
  if (firestore) {
    try {
      await firestore.collection('feedback').add(payload);
    } catch (e) {
      console.warn('Firestore feedback write error:', e.message);
    }
  }
  memoryFeedback.push(payload);
}

module.exports = {
  initFirebase,
  getCachedClaim,
  setCachedClaim,
  saveSession,
  getRecentSessions,
  saveFeedback
};
