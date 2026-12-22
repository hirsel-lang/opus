// Runs page.js in Chromium against the native arm's outputs in <dir> (see
// native.sh) and requires byte equality plus the host properties it reports.
// Usage: node parity.mjs <dir>
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, launch } from './serve.mjs';

const dir = process.argv[2];
const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
const { server, origin } = await serve({ '/web/': join(repo, 'web'), '/native/': join(repo, 'native'), '/data/': dir });
const chromium = await launch('chromium');
let failed = false;
const check = (ok, what, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? ' ' + detail : ''}`); if (!ok) failed = true; };
try {
  const p = await chromium.newPage();
  const logs = [];
  p.on('console', (m) => logs.push(m.text()));
  p.on('pageerror', (e) => logs.push('EXCEPTION ' + e));
  await p.goto(`${origin}/web/test/blank.html`);
  const r = await p.evaluate(() => import('/web/test/page.js').then((m) => m.run()));
  console.log(`chromium ${chromium.version()}`);
  const sha = (b) => createHash('sha256').update(b).digest('hex').slice(0, 16);
  for (const [key, file] of [['voicePkt', 'voice.pkt'], ['voiceDec', 'voice.dec'], ['musicPkt', 'music.pkt'],
    ['musicDec', 'music.dec'], ['dnnLeanDec', 'dnn_lean.dec']]) {
    const got = Buffer.from(r[key], 'base64'), want = readFileSync(join(dir, file));
    check(got.equals(want), `${file} browser == native`, `${got.length} B sha256 ${sha(got)} / ${sha(want)}`);
  }
  // The desktop (opus_dnn) decoder is the reference for DRED-bearing packets.
  {
    const lean = new Float32Array(Buffer.from(r.dnnLeanDec, 'base64').buffer.slice(0));
    const ref = new Float32Array(readFileSync(join(dir, 'dnn_dnn.dec')).buffer.slice(0));
    let se = 0, ss = 0;
    const frames = new Set();
    for (let i = 0; i < ref.length; i++) { const e = lean[i] - ref[i]; se += e * e; ss += ref[i] * ref[i]; if (e) frames.add(Math.floor(i / 960)); }
    const snr = se ? 10 * Math.log10(ss / se) : Infinity;
    check(lean.length === ref.length && snr >= 50, 'lean decode of opus_dnn DRED packets matches the opus_dnn decoder',
      `${frames.size} of ${ref.length / 960} frames differ, SNR ${snr.toFixed(1)} dB`);
  }
  const mem = new Map(r.memory);
  const loanPhase = r.memory.filter(([l]) => !l.startsWith('steady'));
  console.log('memory', JSON.stringify(r.memory));
  check(mem.get('steady start') === mem.get('steady end'), 'linear memory constant over 2000 max-buffer decodes');
  check(loanPhase.every(([l, b], i) => l.startsWith('created') || b === loanPhase[i - 1][1]),
    'no growth from creation through the first (cold) loan to the last call of each stream');
  check(r.refusals.decoder_complexity_lace === 'Unimplemented', 'lean refuses LACE decoder complexity', r.refusals.decoder_complexity_lace);
  check(r.refusals.dred_decoder === 'Unimplemented' && r.refusals.dred_alloc === 'Unimplemented', 'lean refuses DRED decoder and state');
  console.log('lean set_dred_duration:', r.refusals.encoder_dred_duration);
  check(r.released === 'foreign handle released', 'released handle refused', r.released);
  check(/does not match its pin/.test(r.pin), 'altered module refused by its pin');
  const d = r.discard;
  console.log('discard', JSON.stringify(d));
  check(d.counts.join() === '2,3' && d.stamped === 0xcd, 'normal return copies exclusive loans back');
  check(d.trap === 'contained trap: unreachable' && d.loan_after_trap.join() === '1,2,3', 'trap fails the call and copies nothing back');
  check(d.orphan === 'foreign instance discarded', 'handle of discarded instance orphaned');
  check(d.generation === 2 && d.fresh === 2, 'next call instantiates a fresh generation (make + bump from zero)');
  check(d.importing === 'FFI-11: module imports wasi_snapshot_preview1.proc_exit, which nothing binds', 'a module with an import is refused', d.importing);
  if (logs.length) console.log('page logs', logs);
} finally {
  await chromium.close();
  server.close();
}
process.exitCode = failed ? 1 : 0;
