// Decodes the 12 RFC 8251 vectors (24 streams, stereo and mono) in Chrome
// through web/opus.js and scores each with Xiph's opus_compare, as
// scripts/test-rfc8251.sh does for the native build.
// Usage: node rfc8251.mjs <opus_newvectors dir>
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { serve, launch, page } from './cdp.mjs';

const vectors = process.argv[2];
const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
const work = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'rfc8251-'));
const compare = join(work, 'opus_compare');
execFileSync(process.env.CC || 'cc', ['-O2', join(repo, 'scripts/opus_compare.c'), '-lm', '-o', compare]);
const { server, origin } = await serve({ '/web/': join(repo, 'web'), '/native/': join(repo, 'native'), '/vec/': vectors });
const chrome = await launch();
let failed = 0;
try {
  const p = await page(chrome.browser, `${origin}/web/test/blank.html`);
  await p.evaluate(`(async () => {
    const { loadOpus } = await import('/web/opus.js');
    window.opus = await loadOpus('/native/opus.wasm');
  })()`);
  console.log(`chrome ${chrome.version.product}`);
  for (let n = 1; n <= 12; n++) {
    const num = String(n).padStart(2, '0');
    for (const mode of ['stereo', 'mono']) {
      const b64 = await p.evaluate(`(async () => {
        const bits = new Uint8Array(await (await fetch('/vec/testvector${num}.bit')).arrayBuffer());
        const v = new DataView(bits.buffer), ch = '${mode}' === 'stereo' ? 'Stereo' : 'Mono', stride = ch === 'Stereo' ? 4 : 2;
        const dec = opus.decoder(ch), pcm = new Uint8Array(5760 * stride), parts = [];
        let total = 0;
        for (let at = 0; at < bits.length;) {
          const len = v.getUint32(at, false);
          const k = opus.decode(dec, bits.subarray(at + 8, at + 8 + len), pcm);
          parts.push(pcm.slice(0, k * stride)); total += k * stride; at += 8 + len;
        }
        opus.destroyDecoder(dec);
        const out = new Uint8Array(total); let o = 0; for (const q of parts) { out.set(q, o); o += q.length; }
        let s = ''; for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode(...out.subarray(i, i + 0x8000));
        return btoa(s);
      })()`);
      const file = join(work, `decoded_${num}_${mode}.pcm`);
      writeFileSync(file, Buffer.from(b64, 'base64'));
      let line = null;
      for (const ref of [`testvector${num}.dec`, `testvector${num}m.dec`].map((r) => join(vectors, r)).filter(existsSync)) {
        const r = spawnSync(compare, [...(mode === 'stereo' ? ['-s'] : []), ref, file], { encoding: 'utf8' });
        if (r.status === 0) { line = ((r.stdout + r.stderr).match(/Opus quality metric.*/) || ['passed'])[0]; break; }
      }
      if (line) console.log(`PASS testvector${num} (${mode.padEnd(6)}): ${line}`);
      else { console.log(`FAIL testvector${num} (${mode})`); failed++; }
    }
  }
} finally {
  await chrome.close();
  server.close();
  rmSync(work, { recursive: true, force: true });
}
console.log(failed ? `${failed} of 24 streams failed` : 'All 24 RFC 8251 streams passed opus_compare in Chrome.');
process.exitCode = failed ? 1 : 0;
