// rpc-client.mjs — read-only X Layer JSON-RPC client for TapeOut X-Ray.
//
// READ-ONLY BY DESIGN: only eth_call / eth_getCode / eth_blockNumber are
// ever sent. No transaction, no eth_sendTransaction, no signing, no wallet.
// This module is imported by the dashboard (app.js), where `fetch` is the
// USER'S BROWSER fetch — the call goes from the visitor's browser straight
// to a public X Layer RPC. This VM never sends a JSON-RPC request itself:
// outbound POST is blocked by the VM egress proxy, and this build never
// attempts it. The Node test suite runs this same code against a LOCAL stub
// server (tests/test-stub-rpc.mjs) to prove the request/response path works.
import {
  SELECTORS, TAPEOUT_FACTORY_XLAYER, XLAYER_RPC_ENDPOINTS,
  encodeUint256, decodeUint256, decodeAddress, buildEthCall,
} from './verify-core.js';

async function rpc(endpoint, payload, fetchImpl) {
  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(json.error.message || JSON.stringify(json.error));
  return json.result;
}

// Pick the first RPC endpoint that answers eth_blockNumber. Returns
// { endpoint, blockNumber } or { endpoint: null, error }.
export async function pickWorkingEndpoint(endpoints, fetchImpl) {
  let lastError = 'no endpoints configured';
  for (const endpoint of endpoints) {
    try {
      const blockHex = await rpc(endpoint, { jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }, fetchImpl);
      const block = decodeUint256(blockHex);
      if (block === null) throw new Error('unparseable block number');
      return { endpoint, blockNumber: block };
    } catch (e) {
      lastError = `${endpoint}: ${e.message}`;
    }
  }
  return { endpoint: null, error: lastError };
}

async function ethCall(endpoint, to, data, fetchImpl) {
  return rpc(endpoint, buildEthCall(to, data), fetchImpl);
}

// Live-verify a parsed circuit/processor reference against the chain.
// `parsed` comes from parseReference(); `snapshot` is data/snapshot.json.
// Returns { endpoint, blockNumber, checks: [...] } where each check is
// { name, status: 'pass'|'fail'|'unknown'|'unavailable', detail }.
// Statuses are NEVER invented: if the RPC is unreachable, every live check
// reports 'unavailable' and the function says so.
export async function liveVerify(parsed, snapshot, opts = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const endpoints = opts.endpoints ?? XLAYER_RPC_ENDPOINTS;
  const checks = [];
  const picked = await pickWorkingEndpoint(endpoints, fetchImpl);
  if (!picked.endpoint) {
    checks.push({
      name: 'X Layer RPC reachable', status: 'unavailable',
      detail: `No public X Layer RPC answered from this browser (${picked.error}). Live on-chain checks are unavailable right now — this is not evidence the circuit does not exist. Try again, or check the snapshot range result above.`,
    });
    return { endpoint: null, blockNumber: null, checks };
  }
  checks.push({
    name: 'X Layer RPC reachable', status: 'pass',
    detail: `Connected to ${picked.endpoint}; latest block ${picked.blockNumber.toString()}.`,
  });
  const endpoint = picked.endpoint;

  // 1. Factory cpuCount() must equal the snapshot total.
  try {
    const raw = await ethCall(endpoint, TAPEOUT_FACTORY_XLAYER, SELECTORS.cpuCount, fetchImpl);
    const count = decodeUint256(raw);
    if (count === null) throw new Error('unparseable result');
    const expected = snapshot?.xlayer?.processor_count;
    checks.push({
      name: 'Factory cpuCount()', status: expected != null && count === BigInt(expected) ? 'pass' : 'unknown',
      detail: `Factory ${TAPEOUT_FACTORY_XLAYER} reports ${count.toString()} processors on-chain` +
        (expected != null ? ` (snapshot: ${expected}, read ${snapshot.xlayer.read_at}).` : '.'),
    });
  } catch (e) {
    checks.push({ name: 'Factory cpuCount()', status: 'unavailable', detail: `Read failed: ${e.message}` });
  }

  if (parsed.kind === 'address') {
    try {
      const code = await rpc(endpoint, { jsonrpc: '2.0', id: 1, method: 'eth_getCode', params: [parsed.address, 'latest'] }, fetchImpl);
      checks.push({
        name: 'Contract code at address', status: code && code !== '0x' ? 'pass' : 'fail',
        detail: code && code !== '0x'
          ? `Address ${parsed.address} holds contract code (${code.length - 2} hex chars). It is a contract, not an empty account.`
          : `Address ${parsed.address} has no contract code on X Layer. It is not a deployed TapeOut contract.`,
      });
    } catch (e) {
      checks.push({ name: 'Contract code at address', status: 'unavailable', detail: `Read failed: ${e.message}` });
    }
    return { endpoint, blockNumber: picked.blockNumber, checks };
  }

  // 2. Factory cpuAt(n) -> processor contract address.
  let processorAddress = null;
  try {
    const raw = await ethCall(endpoint, TAPEOUT_FACTORY_XLAYER, SELECTORS.cpuAt + encodeUint256(parsed.processorNumber).slice(2), fetchImpl);
    processorAddress = decodeAddress(raw);
    if (!processorAddress || processorAddress === '0x0000000000000000000000000000000000000000') {
      throw new Error('factory returned the zero address');
    }
    checks.push({
      name: `Factory cpuAt(${parsed.processorNumber})`, status: 'pass',
      detail: `Processor ${parsed.processorNumber} contract: ${processorAddress}.`,
    });
  } catch (e) {
    checks.push({ name: `Factory cpuAt(${parsed.processorNumber})`, status: 'unavailable', detail: `Read failed: ${e.message}` });
    return { endpoint, blockNumber: picked.blockNumber, checks };
  }
  if (parsed.kind === 'processor') return { endpoint, blockNumber: picked.blockNumber, checks };

  // 3. Processor nextId() -> circuit exists iff circuitId < nextId.
  let nextId = null;
  try {
    const raw = await ethCall(endpoint, processorAddress, SELECTORS.nextId, fetchImpl);
    nextId = decodeUint256(raw);
    if (nextId === null) throw new Error('unparseable result');
    checks.push({
      name: `Processor nextId()`, status: parsed.circuitId < nextId ? 'pass' : 'fail',
      detail: parsed.circuitId < nextId
        ? `Processor ${parsed.processorNumber} has minted circuits up to ID ${Number(nextId - 1n)} (nextId=${nextId}); circuit ${parsed.circuitId} is within range.`
        : `Processor ${parsed.processorNumber} nextId() is ${nextId}: circuit ${parsed.circuitId} has never been minted on this processor.`,
    });
  } catch (e) {
    checks.push({ name: 'Processor nextId()', status: 'unavailable', detail: `Read failed: ${e.message}` });
  }
  if (nextId !== null && parsed.circuitId >= nextId) {
    return { endpoint, blockNumber: picked.blockNumber, checks };
  }

  // 4. ownerOf(circuitId) -> holder, proves the token exists and is held.
  try {
    const raw = await ethCall(endpoint, processorAddress, SELECTORS.ownerOf + encodeUint256(parsed.circuitId).slice(2), fetchImpl);
    const holder = decodeAddress(raw);
    if (!holder || holder === '0x0000000000000000000000000000000000000000') throw new Error('ownerOf returned the zero address');
    checks.push({
      name: `ownerOf(${parsed.circuitId})`, status: 'pass',
      detail: `Circuit ${parsed.circuitId}.${parsed.processorNumber} exists and is held by ${holder}.`,
    });
  } catch (e) {
    checks.push({
      name: `ownerOf(${parsed.circuitId})`, status: 'fail',
      detail: `ownerOf() call reverted or failed (${e.message}). On an ERC-721 this means the token does not exist — or the processor contract does not expose ownerOf(). Treat as NOT VERIFIED, not as confirmed.`,
    });
  }
  return { endpoint, blockNumber: picked.blockNumber, checks };
}
