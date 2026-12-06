// Logic parity tests: the draft must behave exactly like the live page.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseReference, rangeCheck, andFromNand, halfAdder, nand } from '../src/lib/verify-core.js'

const snapshot = JSON.parse(readFileSync(new URL('../public/data/snapshot.json', import.meta.url)))

test('parseReference accepts circuit.processor / processor / address', () => {
  assert.deepEqual(parseReference('4339.0'), { ok: true, kind: 'circuit', circuitId: 4339, processorNumber: 0, raw: '4339.0' })
  assert.equal(parseReference('0').kind, 'processor')
  assert.equal(parseReference('0x1f09daefa827f02cbb40967cc91b259763760761').kind, 'address')
})

test('parseReference rejects malformed input, never guesses', () => {
  for (const bad of ['', 'abc', '1.2.3', '0.0', '-1', '0x123']) assert.equal(parseReference(bad).ok, false, bad)
})

test('rangeCheck: 1.0 plausible, 1.99999 fails, factory passes', () => {
  const ok = rangeCheck(parseReference('1.0'), snapshot)
  assert.equal(ok[0].status, 'pass')
  assert.equal(ok[1].status, 'unknown')
  assert.equal(rangeCheck(parseReference('1.99999'), snapshot)[0].status, 'fail')
  assert.equal(rangeCheck(parseReference('0x1f09daefa827f02cbb40967cc91b259763760761'), snapshot)[0].status, 'pass')
})

test('gate lab: AND and half-adder truth tables from NANDs only', () => {
  const rows = [[0,0],[0,1],[1,0],[1,1]]
  assert.deepEqual(rows.map(([a,b]) => andFromNand(!!a,!!b) ? 1 : 0), [0,0,0,1])
  assert.deepEqual(rows.map(([a,b]) => { const r = halfAdder(!!a,!!b); return [r.sum?1:0, r.carry?1:0] }),
    [[0,0],[1,0],[1,0],[0,1]])
  assert.equal(nand(true, true), false)
})

test('snapshot carries the four content blocks', () => {
  assert.equal(snapshot.xlayer.processor_count, 481)
  assert.equal(Number(snapshot.xlayer.circuit_count), 12493)
  assert.ok(snapshot.site_index_bsc.sites.length > 0)
  assert.ok(snapshot.daily_activity_bsc.buckets.length > 0)
})
