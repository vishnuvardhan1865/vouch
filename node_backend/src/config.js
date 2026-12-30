// Vouch Node.js Backend Configuration
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });

module.exports = {
  PORT: process.env.PORT || 8000,
  NODE_ENV: process.env.NODE_ENV || 'development',
  GEMINI_API_KEY: (process.env.GEMINI_API_KEY || '').trim().replace(/^["']|["']$/g, ''),
  GEMINI_MODEL: (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim().replace(/^["']|["']$/g, ''),
  SEARCH_PROVIDER: (process.env.SEARCH_PROVIDER || 'duckduckgo').trim().toLowerCase(),
  TAVILY_API_KEY: (process.env.TAVILY_API_KEY || '').trim().replace(/^["']|["']$/g, ''),
  MOCK_MODE: (process.env.MOCK_MODE || '').trim().toLowerCase() === 'true' || !(process.env.GEMINI_API_KEY || '').trim(),
  FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID || 'vouch-ai-factchecker',
  FIREBASE_CLIENT_EMAIL: process.env.FIREBASE_CLIENT_EMAIL || '',
  FIREBASE_PRIVATE_KEY: (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
  MAX_INPUT_CHARS: parseInt(process.env.MAX_INPUT_CHARS || '6000', 10),
  CORS_ORIGINS: process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(',').map(o => o.trim())
    : [
        'http://localhost:3000',
        'http://localhost:5173',
        'http://localhost:8000',
        'http://127.0.0.1:8000',
        ...(process.env.RENDER_EXTERNAL_URL ? [process.env.RENDER_EXTERNAL_URL] : [])
      ]
};
