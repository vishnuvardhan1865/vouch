const http = require('node:http');
const { EventEmitter } = require('node:events');
const { createApp } = require('../src/server');

async function startServer(deps = {}) {
  const app = createApp({
    enableLogging: false,
    enableRateLimit: false,
    ...deps
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    server,
    baseUrl,
    port: address.port,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

function httpRequest(baseUrl, path, options = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, baseUrl);
    const body = options.body !== undefined ? options.body : undefined;
    const headers = { ...(options.headers || {}) };
    if (body !== undefined && headers['Content-Length'] === undefined) {
      headers['Content-Length'] = Buffer.byteLength(body);
    }

    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: options.method || 'GET',
      headers,
      timeout: options.timeout || 5000
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(rawBody); } catch {}
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: rawBody,
          json
        });
      });
    });

    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('Request timed out')); });
    if (body !== undefined) {
      req.write(body);
    }
    req.end();
  });
}

function parseSseText(rawText) {
  const events = [];
  const blocks = String(rawText || '').split('\n\n');
  for (const block of blocks) {
    if (!block.trim()) continue;
    let event = 'message';
    const dataLines = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length === 0) continue;
    const rawData = dataLines.join('\n');
    let data = rawData;
    try { data = JSON.parse(rawData); } catch {}
    events.push({ event, data });
  }
  return events;
}

/**
 * Simulates Node's https.request for deterministic unit tests without network access.
 */
function createMockRequestFn(scenario = {}) {
  return (options, callback) => {
    const req = new EventEmitter();
    req.write = () => {};
    req.destroy = () => { req.destroyed = true; };
    req.end = () => {
      setImmediate(() => {
        if (scenario.error) {
          req.emit('error', new Error(scenario.error));
          return;
        }
        if (scenario.timeout) {
          req.emit('timeout');
          return;
        }
        const res = new EventEmitter();
        res.statusCode = scenario.statusCode !== undefined ? scenario.statusCode : 200;
        res.resume = () => {};
        callback(res);
        setImmediate(() => {
          if (scenario.resError) {
            res.emit('error', new Error(scenario.resError));
            return;
          }
          const chunks = Array.isArray(scenario.chunks)
            ? scenario.chunks
            : [scenario.body !== undefined ? scenario.body : ''];
          for (const chunk of chunks) {
            res.emit('data', chunk);
          }
          res.emit('end');
        });
      });
    };
    return req;
  };
}

module.exports = {
  startServer,
  httpRequest,
  parseSseText,
  createMockRequestFn
};
