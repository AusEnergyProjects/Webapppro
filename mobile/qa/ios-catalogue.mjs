import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';

const device = process.argv[2];
const files = new Map([
  ['/mobile/qa/gems-device.js', '../qa/gems-device.js'],
  ['/mobile/src/lib/gems-products.ts', '../src/lib/gems-products.ts'],
  ['/src/lib/creditex-australian-regulator-date.ts', '../../src/lib/creditex-australian-regulator-date.ts'],
].map(([path, file]) => [path, stripTypeScriptTypes(readFileSync(new URL(file, import.meta.url), 'utf8'))]));

// Serve only the real search module, its clock and the public list endpoint.
// Same-origin transport keeps this simulator test independent of browser CORS.
const server = createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');
  if (pathname === '/') {
    console.log(req.headers['user-agent']);
    return res.writeHead(200, { 'Content-Type': 'text/html' })
      .end('<script type="module" src="/mobile/qa/gems-device.js"></script>');
  }
  if (files.has(pathname)) return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(files.get(pathname));
  if (pathname === '/api/creditex/official-products' && req.method === 'GET'
      && searchParams.has('productKind') && !searchParams.has('continueRegistry')) {
    const response = await fetch('https://ausenergyassessments.com/api/creditex/official-products?' + searchParams,
      { signal: AbortSignal.timeout(20000) });
    console.log(searchParams.get('productKind'), response.status);
    return res.writeHead(response.status, { 'Content-Type': 'application/json' }).end(await response.text());
  }
  if (pathname === '/result' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    const result = JSON.parse(body);
    console.log(result);
    res.writeHead(204).end();
    if (!/iPhone.*Safari/.test(req.headers['user-agent']) || !result.snapshotId
        || Object.keys(result.counts).length !== 11) process.exitCode = 1;
    server.close();
    return;
  }
  res.writeHead(404).end();
});

server.listen(0, '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + server.address().port;
  execFileSync('xcrun', ['simctl', 'openurl', device, url]);
  setTimeout(() => { throw Error('No result from iPhone Safari'); }, 240000).unref();
});
