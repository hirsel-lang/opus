// Browser host for a Hirsel contained foreign module (docs/spec/foreign.md
// FFI-11..FFI-14): pin and shape admission, null WASI imports, copied loans,
// per-instance handles with generations, and discard on trap.
//
// Hirsel gap: the Hirsel web runtime has no contained host, and a compute
// export cannot carry Foreign, so the shell instantiates the module itself.
// This host enforces no byte limit and no step bound (V8 has no fuel), and
// V8 does not canonicalize NaNs inside the module as Wasmtime does.

export class ContainedFailure extends Error {}

const EBADF = 8, ENOSYS = 52;
class Exit { constructor(code) { this.code = code >>> 0; } }

function nullImports(memory) {
  const ebadf = () => EBADF, nosys = () => ENOSYS, zero = () => 0;
  const sizes = (a, b) => { const v = new DataView(memory().buffer); v.setUint32(a, 0, true); v.setUint32(b, 0, true); return 0; };
  return {
    args_sizes_get: sizes, environ_sizes_get: sizes, args_get: zero, environ_get: zero,
    fd_write: ebadf, fd_read: ebadf, fd_close: ebadf, fd_seek: ebadf, fd_fdstat_get: ebadf,
    fd_prestat_get: ebadf, fd_prestat_dir_name: ebadf,
    clock_time_get: nosys, clock_res_get: nosys, random_get: nosys, poll_oneoff: nosys,
    sched_yield: zero,
    proc_exit: (c) => { throw new Exit(c); },
  };
}

const TRAPS = [
  [/unreachable/, 'unreachable'], [/memory access out of bounds|out of bounds memory/, 'memory out of bounds'],
  [/table index is out of bounds|table.*out of bounds/, 'table out of bounds'], [/null function|null/, 'indirect call to null'],
  [/signature mismatch/, 'bad signature'], [/divide by zero|division by zero|remainder by zero/, 'integer division by zero'],
  [/float unrepresentable|invalid conversion/, 'bad conversion to integer'], [/integer overflow|divide result unrepresentable/, 'integer overflow'],
];

function trapText(err) {
  if (err instanceof Exit) return `exit ${err.code}`;
  if (err instanceof RangeError && /call stack/.test(err.message)) return 'stack overflow';
  if (err instanceof WebAssembly.RuntimeError) {
    for (const [re, text] of TRAPS) if (re.test(err.message)) return text;
    return err.message;
  }
  return null;
}

// Section ids of a core module, to refuse a start section (FFI-11).
function sectionIds(bytes) {
  const ids = [];
  let at = 8;
  while (at < bytes.length) {
    const id = bytes[at++];
    let size = 0, shift = 0, b;
    do { b = bytes[at++]; size |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80);
    ids.push(id);
    at += size >>> 0;
  }
  return ids;
}

const TYPE = /^(mut list u8|list u8|handle \S+|take \S+|[iu](8|16|32|64)|f32|f64)$/;

// One `hirsel_abi` line: `NAME contained (P, ...) -> R`.
function parseAbi(text, prefix) {
  const table = new Map();
  for (const line of text.split('\n').filter(Boolean)) {
    const m = line.match(/^(\S+) contained \((.*)\) -> (.+)$/);
    if (!m || !m[1].startsWith(prefix)) throw new ContainedFailure(`FFI-11: unreadable ABI line ${line}`);
    const params = m[2] ? m[2].split(', ') : [];
    for (const p of params) if (!TYPE.test(p)) throw new ContainedFailure(`FFI-11: unknown ABI type ${p} in ${m[1]}`);
    table.set(m[1].slice(prefix.length), { symbol: m[1], params, result: m[3] });
  }
  return table;
}

async function sha256hex(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(d, (x) => x.toString(16).padStart(2, '0')).join('');
}

export class Handle {
  constructor(kind, generation, address) { this.kind = kind; this.generation = generation; this.address = address; this.state = 'live'; }
}

// Admits `bytes` against its pin and shape and returns a host whose `call`
// runs one contained function on this task's instance.
export async function containedModule(bytes, { sha256, prefix }) {
  bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const found = await sha256hex(bytes);
  if (found !== sha256) throw new ContainedFailure(`FFI-11: module does not match its pin: expected sha256 ${sha256}, found sha256 ${found}`);
  if (bytes[0] !== 0 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d || bytes[4] !== 1 || bytes[5] | bytes[6] | bytes[7])
    throw new ContainedFailure('FFI-11: not a core WebAssembly module');
  const module = await WebAssembly.compile(bytes);
  if (sectionIds(bytes).includes(8)) throw new ContainedFailure('FFI-11: module has a start function');
  const nulls = Object.keys(nullImports(null));
  for (const imp of WebAssembly.Module.imports(module)) {
    if (imp.kind !== 'function' || imp.module !== 'wasi_snapshot_preview1' || !nulls.includes(imp.name))
      throw new ContainedFailure(`FFI-11: module imports ${imp.module}.${imp.name}, which is not a null import`);
  }
  const exports = WebAssembly.Module.exports(module);
  const memories = exports.filter((e) => e.kind === 'memory');
  if (memories.length !== 1 || memories[0].name !== 'memory') throw new ContainedFailure('FFI-11: a memory not exported as memory');
  for (const e of exports) {
    if (e.name === '_start') throw new ContainedFailure('FFI-11: module exports _start');
    if (e.kind === 'function' && e.name !== '_initialize' && !e.name.startsWith(prefix))
      throw new ContainedFailure(`FFI-11: module exports ${e.name}, which does not start with the prefix ${prefix}`);
  }
  const abiSections = WebAssembly.Module.customSections(module, 'hirsel_abi');
  if (abiSections.length !== 1) throw new ContainedFailure('FFI-11: module has no ABI text');
  const abi = parseAbi(new TextDecoder().decode(abiSections[0]), prefix);
  const loanArea = `${prefix}loan_area`;

  let instance = null, generation = 0, mem = null;
  const memory = () => instance.exports.memory;
  const view = () => {
    const buf = memory().buffer;
    if (!mem || mem.buffer !== buf) mem = new Uint8Array(buf);
    return mem;
  };

  function discard() { instance = null; mem = null; }

  function trapped(err) {
    const text = trapText(err);
    if (text === null) throw err;
    discard();
    return new ContainedFailure(`contained trap: ${text}`);
  }

  function instantiate() {
    generation += 1;
    let made;
    try {
      made = new WebAssembly.Instance(module, { wasi_snapshot_preview1: nullImports(() => made.exports.memory) });
      made.exports._initialize?.();
    } catch (err) {
      const text = trapText(err);
      if (text === null) throw err;
      throw new ContainedFailure(`contained trap: ${text}`);
    }
    instance = made;
  }

  function preflight(sig, args) {
    if (args.length !== sig.params.length) throw new ContainedFailure(`${sig.symbol} takes ${sig.params.length} arguments`);
    sig.params.forEach((p, i) => {
      if (!p.startsWith('handle ') && !p.startsWith('take ')) return;
      const h = args[i];
      if (!(h instanceof Handle) || h.kind !== p.slice(p.indexOf(' ') + 1)) throw new ContainedFailure(`${sig.symbol}: argument ${i} is not a ${p}`);
      if (h.state !== 'live') throw new ContainedFailure('foreign handle released');
      if (h.generation !== generation || !instance) {
        if (p.startsWith('take ')) h.state = 'consumed';
        throw new ContainedFailure('foreign instance discarded');
      }
    });
  }

  function call(name, ...args) {
    const sig = abi.get(name);
    if (!sig) throw new ContainedFailure(`no contained function ${prefix}${name}`);
    preflight(sig, args);
    if (!instance) instantiate();
    const e = instance.exports;
    const loans = [];
    let total = 0;
    sig.params.forEach((p, i) => {
      if (p.endsWith('list u8')) { loans.push({ i, bytes: args[i], exclusive: p.startsWith('mut '), at: total }); total += (args[i].length + 7) & ~7; }
    });
    if (total > 2 ** 32 - 8) throw new ContainedFailure('contained loans exceed linear memory');
    const wasmArgs = [];
    try {
      let base = 0;
      if (loans.length) {
        base = e[loanArea](total) >>> 0;
        if (base === 0 || base % 8 || base + total > memory().buffer.byteLength) throw new ContainedFailure('contained loan area out of bounds');
        const m = view();
        for (const l of loans) m.set(l.bytes, base + l.at);
      }
      let next = 0;
      sig.params.forEach((p, i) => {
        if (p.endsWith('list u8')) { const l = loans[next++]; wasmArgs.push(base + l.at, l.bytes.length); }
        else if (p.startsWith('handle ') || p.startsWith('take ')) wasmArgs.push(args[i].address);
        else if (p === 'u64' || p === 'i64') wasmArgs.push(BigInt.asIntN(64, BigInt(args[i])));
        else wasmArgs.push(args[i]);
      });
      sig.params.forEach((p, i) => { if (p.startsWith('take ')) args[i].state = 'consumed'; });
      const r = e[sig.symbol](...wasmArgs);
      if (loans.some((l) => l.exclusive)) {
        const m = view();
        for (const l of loans) if (l.exclusive) l.bytes.set(m.subarray(base + l.at, base + l.at + l.bytes.length));
      }
      return result(sig.result, r);
    } catch (err) {
      if (err instanceof ContainedFailure) throw err;
      throw trapped(err);
    }
  }

  function result(type, r) {
    if (type === '()') return undefined;
    if (type.startsWith('new ')) return (r >>> 0) === 0 ? null : new Handle(type.slice(4), generation, r >>> 0);
    switch (type) {
      case 'u8': return r & 0xff;
      case 'u16': return r & 0xffff;
      case 'u32': return r >>> 0;
      case 'i8': return (r << 24) >> 24;
      case 'i16': return (r << 16) >> 16;
      case 'i32': return r | 0;
      case 'u64': return BigInt.asUintN(64, r);
      default: return r;
    }
  }

  return {
    call,
    generation: () => generation,
    memoryBytes: () => (instance ? memory().buffer.byteLength : 0),
    has: (name) => abi.has(name),
  };
}
