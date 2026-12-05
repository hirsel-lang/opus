// Decodes the RFC 8251 vectors (each in stereo and mono) through web/opus.js in
// every browser named by $OPUS_BROWSERS (default chromium,firefox). Each stream
// must equal the native Hirsel decoder's PCM byte for byte and pass Xiph's
// opus_compare. A vector counts only when both its streams pass; any vector
// short of 12 of 12 is red, including zero.
// Usage: node rfc8251.mjs <native stage dir> <opus_newvectors dir> <opus_compare>
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { serve, launch } from './serve.mjs';

const [native, vectors, compare] = process.argv.slice(2);
const EXPECTED = 12;
const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
const browsers = (process.env.OPUS_BROWSERS || 'chromium,firefox').split(',').filter(Boolean);
const nums = readdirSync(vectors).map((f) => f.match(/^testvector(\d\d)\.bit$/)?.[1]).filter(Boolean).sort();
const work = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'rfc8251-web-'));
const sha = (b) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const { server, origin } = await serve({ '/web/': join(repo, 'web'), '/native/': join(repo, 'native'), '/vec/': vectors });

// Decodes one stream in the page exactly as scripts/rfc8251_decode does.
async function decodeIn(page, num, mode) {
  const b64 = await page.evaluate(async ([num, mode]) => {
    const bits = new Uint8Array(await (await fetch(`/vec/testvector${num}.bit`)).arrayBuffer());
    const v = new DataView(bits.buffer), stride = mode === 'stereo' ? 4 : 2;
    const dec = window.opus.decoder(mode === 'stereo' ? 'Stereo' : 'Mono'), pcm = new Uint8Array(5760 * stride), parts = [];
    let total = 0;
    for (let at = 0; at < bits.length;) {
      const len = v.getUint32(at, false);
      const k = window.opus.decode(dec, bits.subarray(at + 8, at + 8 + len), pcm);
      parts.push(pcm.slice(0, k * stride)); total += k * stride; at += 8 + len;
    }
    window.opus.destroyDecoder(dec);
    const out = new Uint8Array(total); let o = 0; for (const q of parts) { out.set(q, o); o += q.length; }
    let s = ''; for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode(...out.subarray(i, i + 0x8000));
    return btoa(s);
  }, [num, mode]);
  return Buffer.from(b64, 'base64');
}

function check(num, mode, got) {
  const nativeFile = join(native, `decoded_${num}_${mode}.pcm`);
  if (!existsSync(nativeFile)) return `no native output ${nativeFile}`;
  const want = readFileSync(nativeFile);
  if (!got.equals(want)) {
    let at = 0; while (at < Math.min(got.length, want.length) && got[at] === want[at]) at++;
    return `differs from native at byte ${at} (${got.length} B sha256 ${sha(got)} / native ${want.length} B ${sha(want)})`;
  }
  const file = join(work, `decoded_${num}_${mode}.pcm`);
  writeFileSync(file, got);
  for (const ref of [`testvector${num}.dec`, `testvector${num}m.dec`].map((r) => join(vectors, r)).filter(existsSync)) {
    const r = spawnSync(compare, [...(mode === 'stereo' ? ['-s'] : []), ref, file], { encoding: 'utf8' });
    if (r.status === 0) return { line: ((r.stdout + r.stderr).match(/Opus quality metric.*/) || ['passed'])[0], bytes: got.length };
  }
  return 'failed the opus_compare quality bound';
}

const summary = [];
let red = nums.length !== EXPECTED;
if (red) console.log(`FAIL found ${nums.length} RFC 8251 vectors in ${vectors}, want ${EXPECTED}`);
try {
  for (const name of browsers) {
    let vectorsPassed = 0, streamsPassed = 0, browser;
    try {
      browser = await launch(name);
      const page = await browser.newPage();
      page.on('pageerror', (e) => console.log(`${name} page error: ${e}`));
      await page.goto(`${origin}/web/test/blank.html`);
      await page.evaluate(async () => {
        const { loadOpus } = await import('/web/opus.js');
        window.opus = await loadOpus('/native/opus.wasm');
      });
      console.log(`${name} ${browser.version()}`);
      for (const num of nums) {
        let both = true;
        for (const mode of ['stereo', 'mono']) {
          const r = check(num, mode, await decodeIn(page, num, mode));
          if (typeof r === 'string') { both = false; console.log(`FAIL ${name} testvector${num} (${mode}): ${r}`); }
          else { streamsPassed++; console.log(`PASS ${name} testvector${num} (${mode.padEnd(6)}): ${r.bytes} B == native; ${r.line}`); }
        }
        if (both) vectorsPassed++;
      }
    } catch (e) {
      console.log(`FAIL ${name}: ${e.message.split('\n')[0]}`);
    } finally {
      await browser?.close();
    }
    if (vectorsPassed !== EXPECTED) red = true;
    summary.push(`${name}: ${vectorsPassed} of ${EXPECTED} vectors (${streamsPassed} of ${2 * EXPECTED} streams) bit-exact with native and passing opus_compare`);
  }
} finally {
  server.close();
  rmSync(work, { recursive: true, force: true });
}
for (const line of summary) console.log(line);
if (!browsers.length) { console.log('FAIL no browsers selected'); red = true; }
process.exitCode = red ? 1 : 0;
