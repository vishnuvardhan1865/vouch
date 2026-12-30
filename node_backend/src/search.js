const https = require('https');
const config = require('./config');

/**
 * Allows only absolute http:// or https:// URLs. Returns empty string otherwise.
 */
function sanitizeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

function decodeHtmlEntities(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x27;/g, "'");
}

function stripHtml(str) {
  if (!str || typeof str !== 'string') return '';
  return decodeHtmlEntities(str.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
}

function parseDuckDuckGoResults(html, maxResults = 4) {
  if (!html || typeof html !== 'string') return [];
  const results = [];
  const resultRegex = /<a[^>]*class="[^"]*result__url[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = resultRegex.exec(html)) !== null && results.length < maxResults) {
    let url = decodeHtmlEntities(match[1].trim());
    if (url.includes('uddg=')) {
      try {
        const parsedUrl = new URL(url.startsWith('http') ? url : 'https://duckduckgo.com' + (url.startsWith('/') ? url : '/' + url));
        const extracted = parsedUrl.searchParams.get('uddg');
        if (extracted) url = extracted;
      } catch {
        url = '';
      }
    }
    const safeUrl = sanitizeUrl(url);
    if (!safeUrl || safeUrl.includes('duckduckgo.com')) continue;

    const title = stripHtml(match[2]) || safeUrl;
    const snippet = stripHtml(match[3]);
    results.push({ title, url: safeUrl, snippet });
  }
  return results;
}

/**
 * Searches the web using Tavily or DuckDuckGo, automatically falling back
 * to the official Wikipedia API (zero key, cloud-friendly) when primary search returns empty.
 */
async function searchWeb(query, maxResults = 4, options = {}) {
  const cleanQuery = typeof query === 'string' ? query.trim() : '';
  if (!cleanQuery) return [];
  const limit = Number.isInteger(maxResults) && maxResults > 0 ? Math.min(maxResults, 10) : 4;
  const provider = options.provider || config.SEARCH_PROVIDER;
  const tavilyKey = options.tavilyApiKey !== undefined ? options.tavilyApiKey : config.TAVILY_API_KEY;
  const requestFn = options.requestFn || https.request;
  const enableWikiFallback = options.enableWikiFallback !== false;

  let results = [];
  if (provider === 'tavily' && tavilyKey) {
    results = await searchTavily(cleanQuery, limit, tavilyKey, requestFn);
  } else {
    results = await searchDuckDuckGo(cleanQuery, limit, requestFn);
  }

  if (results.length === 0 && enableWikiFallback) {
    results = await searchWikipedia(cleanQuery, limit, requestFn);
  }

  return results;
}

function searchWikipedia(query, maxResults, requestFn = https.request) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };

    const encoded = encodeURIComponent(query);
    const options = {
      hostname: 'en.wikipedia.org',
      port: 443,
      path: `/w/api.php?action=query&list=search&srsearch=${encoded}&srlimit=${maxResults}&format=json&utf8=1`,
      method: 'GET',
      headers: {
        'User-Agent': 'VouchFactChecker/2.0 (https://vouch-fact-checker.onrender.com)'
      },
      timeout: 6000
    };

    let req;
    try {
      req = requestFn(options, (res) => {
        if (!res || res.statusCode < 200 || res.statusCode >= 300) {
          res?.resume?.();
          return finish([]);
        }
        let body = '';
        res.on('data', chunk => { body += chunk; });
        res.on('error', () => finish([]));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            const items = Array.isArray(parsed?.query?.search) ? parsed.query.search : [];
            const results = items
              .map(item => {
                const title = typeof item?.title === 'string' ? item.title.trim() : '';
                if (!title) return null;
                const url = sanitizeUrl(`https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`);
                if (!url) return null;
                return {
                  title: `${title} - Wikipedia`,
                  url,
                  snippet: stripHtml(item.snippet || '')
                };
              })
              .filter(Boolean)
              .slice(0, maxResults);
            finish(results);
          } catch {
            finish([]);
          }
        });
      });
    } catch {
      return finish([]);
    }

    req.on('error', () => finish([]));
    req.on('timeout', () => { req.destroy?.(); finish([]); });
    req.end();
  });
}

function searchTavily(query, maxResults, apiKey, requestFn = https.request) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };

    const data = JSON.stringify({
      api_key: apiKey,
      query,
      search_depth: 'basic',
      max_results: maxResults,
      include_answer: false
    });

    let req;
    try {
      req = requestFn({
        hostname: 'api.tavily.com',
        port: 443,
        path: '/search',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data)
        },
        timeout: 5000
      }, (res) => {
        if (!res || res.statusCode < 200 || res.statusCode >= 300) {
          res?.resume?.();
          return finish([]);
        }
        let body = '';
        res.on('data', chunk => { body += chunk; });
        res.on('error', () => finish([]));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            const results = Array.isArray(parsed?.results)
              ? parsed.results
                  .map(r => {
                    const url = sanitizeUrl(r?.url);
                    if (!url) return null;
                    return {
                      title: typeof r.title === 'string' && r.title.trim() ? r.title.trim() : url,
                      url,
                      snippet: typeof r.content === 'string' ? r.content.trim() : ''
                    };
                  })
                  .filter(Boolean)
                  .slice(0, maxResults)
              : [];
            finish(results);
          } catch {
            finish([]);
          }
        });
      });
    } catch {
      return finish([]);
    }

    req.on('error', () => finish([]));
    req.on('timeout', () => { req.destroy?.(); finish([]); });
    req.write(data);
    req.end();
  });
}

function searchDuckDuckGo(query, maxResults, requestFn = https.request) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };

    const encoded = encodeURIComponent(query);
    const options = {
      hostname: 'html.duckduckgo.com',
      port: 443,
      path: `/html/?q=${encoded}`,
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      },
      timeout: 6000
    };

    let req;
    try {
      req = requestFn(options, (res) => {
        if (!res || res.statusCode < 200 || res.statusCode >= 300) {
          res?.resume?.();
          return finish([]);
        }
        let html = '';
        res.on('data', chunk => { html += chunk; });
        res.on('error', () => finish([]));
        res.on('end', () => {
          const results = parseDuckDuckGoResults(html, maxResults);
          finish(results);
        });
      });
    } catch {
      return finish([]);
    }

    req.on('error', () => finish([]));
    req.on('timeout', () => { req.destroy?.(); finish([]); });
    req.end();
  });
}

module.exports = {
  searchWeb,
  searchWikipedia,
  sanitizeUrl,
  decodeHtmlEntities,
  stripHtml,
  parseDuckDuckGoResults
};
