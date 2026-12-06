// verify-core.mjs — pure, DOM-free logic for TapeOut X-Ray.
// Used by the dashboard (app.js) and by the Node test suite (tests/test.mjs).
// No network calls here; the RPC transport lives in app.js (browser fetch).
// All selectors below were derived with ethers v6:
//   ethers.id('cpuCount()').slice(0,10) === '0xa94da8a7', etc.
// See BUILD.md for the derivation command.

// ---- Chain constants (cross-verified in RECON.md §6.2 / §12) ----
export const XLAYER_CHAIN_ID = 196;
export const TAPEOUT_FACTORY_XLAYER = '0x1f09daefa827f02cbb40967cc91b259763760761';
export const TAPEOUT_MARKET_XLAYER = '0xd89f358c48a7B632c9845af2a02A32eB90DD75DB';
export const XLAYER_RPC_ENDPOINTS = [
  'https://rpc.xlayer.tech', // official X Layer RPC (OKX docs)
  'https://xlayer.drpc.org', // DRPC public endpoint (fallback)
  'https://rpc.ankr.com/xlayer', // Ankr public endpoint (fallback)
];
export const TAPEOUT_WORK_CHAINS_API = 'https://tapeout.work/api/v1/chains';

// Function selectors (first 4 bytes of keccak256 of the signature).
export const SELECTORS = {
  cpuCount: '0xa94da8a7', // cpuCount() -> uint256
  cpuAt: '0x4bc7cbbd', // cpuAt(uint256) -> address
  nextId: '0x61b8ce8c', // nextId() -> uint256 (next circuit id on a processor)
  ownerOf: '0x6352211e', // ownerOf(uint256) -> address
  name: '0x06fdde03', // name() -> string
  symbol: '0x95d89b41', // symbol() -> string
};

// ---- Reference parsing ----
// Accepted forms:
//   "4339.0"          -> circuit 4339 on processor 0   (TapeOut token.processor notation)
//   "1.0"             -> circuit 1 on processor 0 (Genesis CPU)
//   "0"               -> processor 0 (no circuit)
//   "0x1f09..."       -> a contract address (factory / processor / container)
// Anything else is malformed and must be rejected, never guessed.
export function parseReference(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return { ok: false, kind: 'empty', error: 'Empty input. Enter a circuit like 4339.0, a processor number like 0, or a contract address.' };
  if (/^0x[0-9a-fA-F]{40}$/i.test(raw)) {
    return { ok: true, kind: 'address', address: raw.toLowerCase(), raw };
  }
  const m = raw.match(/^(\d+)\.(\d+)$/);
  if (m) {
    const circuitId = Number(m[1]);
    const processorNumber = Number(m[2]);
    if (!Number.isSafeInteger(circuitId) || !Number.isSafeInteger(processorNumber)) {
      return { ok: false, kind: 'circuit', error: 'Numbers too large to be a circuit reference.' };
    }
    if (circuitId < 1) {
      return { ok: false, kind: 'circuit', error: 'Circuit IDs start at 1 (circuit 0 does not exist).' };
    }
    return { ok: true, kind: 'circuit', circuitId, processorNumber, raw };
  }
  if (/^\d+$/.test(raw)) {
    const processorNumber = Number(raw);
    if (!Number.isSafeInteger(processorNumber)) {
      return { ok: false, kind: 'processor', error: 'Number too large to be a processor number.' };
    }
    return { ok: true, kind: 'processor', processorNumber, raw };
  }
  return {
    ok: false, kind: 'unknown',
    error: 'Unrecognised format. Use circuit.processor (e.g. 4339.0), a processor number (e.g. 0), or a 0x contract address.',
  };
}

// ---- Range check against the live snapshot (tapeout.work /api/v1/chains) ----
// Returns checks; never claims a circuit exists — existence needs the on-chain
// nextId()/ownerOf() reads, which run in the browser (see app.js).
export function rangeCheck(parsed, snapshot) {
  const checks = [];
  if (!parsed.ok) return [{ name: 'Format', status: 'fail', detail: parsed.error }];
  const xl = snapshot?.xlayer;
  if (!xl || typeof xl.processor_count !== 'number') {
    return [{ name: 'Snapshot data', status: 'unavailable', detail: 'No X Layer snapshot loaded — cannot range-check. Live data unavailable, not zero.' }];
  }
  if (parsed.kind === 'address') {
    const addr = parsed.address;
    if (addr === TAPEOUT_FACTORY_XLAYER.toLowerCase()) {
      checks.push({ name: 'Factory address', status: 'pass', detail: `Matches the verified X Layer TapeOut factory ${TAPEOUT_FACTORY_XLAYER} (chain ${XLAYER_CHAIN_ID}).` });
    } else if (addr === TAPEOUT_MARKET_XLAYER.toLowerCase()) {
      checks.push({ name: 'Market address', status: 'pass', detail: `Matches the verified X Layer TapeOut market contract ${TAPEOUT_MARKET_XLAYER}.` });
    } else {
      checks.push({ name: 'Address', status: 'unknown', detail: 'Address is not the known factory or market contract. It may still be a processor, container or unrelated contract — confirm with an on-chain read (eth_getCode / cpuAt) in the live check below.' });
    }
    return checks;
  }
  const n = parsed.processorNumber;
  if (n < 0 || n >= xl.processor_count) {
    checks.push({
      name: 'Processor exists', status: 'fail',
      detail: `Processor ${n} is out of range: X Layer has ${xl.processor_count} processors (numbers 0–${xl.processor_count - 1}) as of ${xl.read_at}. No such processor exists.`,
    });
    return checks;
  }
  checks.push({
    name: 'Processor exists', status: 'pass',
    detail: `Processor ${n} is within range (0–${xl.processor_count - 1}). ${xl.processors_with_circuits} of ${xl.processor_count} processors have circuits.`,
  });
  if (parsed.kind === 'circuit') {
    checks.push({
      name: 'Circuit exists', status: 'unknown',
      detail: `Circuit ${parsed.circuitId} on processor ${n}: the public API publishes only chain totals (${xl.circuit_count} circuits on X Layer), not per-processor counts. Run the live check below — it reads nextId() and ownerOf(${parsed.circuitId}) on-chain. A circuit exists only if ${parsed.circuitId} < nextId() and ownerOf() does not revert.`,
    });
    if (parsed.circuitId > Number(xl.circuit_count)) {
      checks.push({
        name: 'Circuit ID sanity', status: 'fail',
        detail: `Circuit ${parsed.circuitId} exceeds the total number of circuits on X Layer (${xl.circuit_count}). It cannot exist.`,
      });
    }
  }
  return checks;
}

// ---- ABI helpers (no library needed) ----
export function encodeUint256(n) {
  const v = BigInt(n);
  if (v < 0n) throw new RangeError('uint256 cannot be negative');
  return '0x' + v.toString(16).padStart(64, '0');
}
export function decodeUint256(hex) {
  if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]*$/.test(hex)) return null;
  const h = hex.slice(2).padStart(64, '0').slice(-64);
  if (!/^[0-9a-fA-F]{64}$/.test(h)) return null;
  return BigInt('0x' + h);
}
export function decodeAddress(hex) {
  if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]*$/.test(hex)) return null;
  const h = hex.slice(2).padStart(64, '0').slice(-64);
  return '0x' + h.slice(24);
}
export function buildEthCall(to, data) {
  return { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] };
}

// ---- Local NAND-gate simulator ----
// TapeOut's atomic units are NAND gates and LATCHes. This is a LOCAL,
// off-chain simulation of that gate model, for teaching/demonstration only.
// It does NOT evaluate any on-chain circuit and must never be presented as one.
// A NAND bakes the truth table: out = NOT (a AND b).
export function nand(a, b) {
  return !(a && b);
}
// AND built from NANDs (the classic construction): AND(a,b) = NAND(NAND(a,b), NAND(a,b))
export function andFromNand(a, b) {
  const n = nand(a, b);
  return nand(n, n);
}
// Half-adder from NANDs only: sum = a XOR b, carry = a AND b.
export function halfAdder(a, b) {
  const n1 = nand(a, b);
  const n2 = nand(a, n1);
  const n3 = nand(b, n1);
  const sum = nand(n2, n3); // XOR via NANDs
  const carry = nand(n1, n1); // AND via NANDs
  return { sum, carry };
}
export function truthTable(fn, inputs) {
  return inputs.map((row) => ({ inputs: row, output: fn(...row) }));
}
