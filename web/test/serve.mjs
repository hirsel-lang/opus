// Static file server for the browser checks: serve({ '/prefix/': '/abs/dir' }).
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.wasm': 'application/wasm', '.json': 'application/json', '.wav': 'audio/wav' };

export function serve(roots) {
  const server = createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    for (const [prefix, dir] of Object.entries(roots)) {
      if (!url.startsWith(prefix)) continue;
      const file = resolve(dir, '.' + url.slice(prefix.length - 1));
      if (!file.startsWith(resolve(dir)) || !existsSync(file) || statSync(file).isDirectory()) break;
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream',
        'cache-control': 'no-store' });
      res.end(readFileSync(file));
      return;
    }
    res.writeHead(404); res.end();
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, origin: `http://127.0.0.1:${server.address().port}` })));
}

// Launch a Playwright browser. $CHROME / $FIREFOX select a local binary instead
// of Playwright's download; a local Chrome keeps its sandbox.
export async function launch(name) {
  const pw = await import('playwright');
  if (name === 'chromium') {
    return process.env.CHROME
      ? pw.chromium.launch({ executablePath: process.env.CHROME, chromiumSandbox: true })
      : pw.chromium.launch();
  }
  if (name === 'firefox') {
    return pw.firefox.launch(process.env.FIREFOX ? { executablePath: process.env.FIREFOX } : {});
  }
  throw Error(`unknown browser ${name}`);
}
