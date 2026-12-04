// A hand-assembled contained module for host discard tests. Prefix `t_`;
// one mutable global counts calls since instantiation.
const leb = (n) => { const o = []; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; o.push(b); } while (n); return o; };
const str = (s) => [...leb(s.length), ...new TextEncoder().encode(s)];
const vec = (items) => [...leb(items.length), ...items.flat()];
const section = (id, body) => [id, ...leb(body.length), ...body];
const I32 = 0x7f;
const fn = (params, results) => [0x60, ...vec(params.map((p) => [p])), ...vec(results.map((r) => [r]))];

export function trapModule(kind) {
  const types = [fn([I32], [I32]), fn([I32, I32], [I32]), fn([I32, I32, I32], []), fn([I32], [])];
  const bump = [0x23, 0, 0x41, 1, 0x6a, 0x24, 0];
  const bodies = [
    [0x41, 8],                                        // t_loan_area
    [...bump, 0x41, 16],                              // t_make
    [...bump, 0x23, 0],                               // t_bump
    [0x20, 1, 0x41, 0xab, 0x01, 0x3a, 0, 0, 0x00],    // t_trap: stores, then unreachable
    [0x41, 7, 0x10, 0],                               // t_exit: proc_exit(7)
    [0x20, 1, 0x41, 0xcd, 0x01, 0x3a, 0, 0],          // t_stamp: stores and returns
  ].map((b) => { const body = [0, ...b, 0x0b]; return [...leb(body.length), ...body]; });
  const names = ['t_loan_area', 't_make', 't_bump', 't_trap', 't_exit', 't_stamp'];
  const abi = [
    `t_bump contained (handle ${kind}) -> i32`, `t_exit contained (handle ${kind}) -> ()`,
    `t_make contained (mut list u8) -> new ${kind}`, `t_stamp contained (handle ${kind}, mut list u8) -> ()`,
    `t_trap contained (handle ${kind}, mut list u8) -> ()`,
  ].join('\n') + '\n';
  return new Uint8Array([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, vec(types)),
    ...section(2, vec([[...str('wasi_snapshot_preview1'), ...str('proc_exit'), 0, 3]])),
    ...section(3, vec([[0], [1], [0], [2], [3], [2]])),
    ...section(5, vec([[0, 1]])),
    ...section(6, vec([[I32, 1, 0x41, 0, 0x0b]])),
    ...section(7, vec([[...str('memory'), 2, 0], ...names.map((n, i) => [...str(n), 0, i + 1])])),
    ...section(10, vec(bodies)),
    ...section(0, [...str('hirsel_abi'), ...new TextEncoder().encode(abi)]),
  ]);
}
