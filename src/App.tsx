// TapeOut X-Ray — liquid-glass draft.
//
// Same content, data and read-only logic as the live page
// (https://sakurc.github.io/tapeout-xray/); only the visual/interaction
// layer changed, rebuilt on bilalgursen/liquid-glass components.
// Data flow (all read-only):
//   1. data/snapshot.json (same-origin, dated build-time fetch of tapeout.work)
//   2. Optional "Refresh live counts": GET https://tapeout.work/api/v1/chains
//   3. Optional "Run live on-chain check": read-only eth_call POSTs from THIS
//      BROWSER to a public X Layer RPC (see lib/rpc-client.js).
// No wallet, no transaction, no signing, no account, no tracking.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GlassBadge } from '@/components/liquid-glass/glass-badge'
import { GlassButton } from '@/components/liquid-glass/glass-button'
import { GlassCard } from '@/components/liquid-glass/glass-card'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassTabs } from '@/components/liquid-glass/glass-tabs'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import {
  parseReference,
  rangeCheck,
  andFromNand,
  halfAdder,
  TAPEOUT_WORK_CHAINS_API,
} from '@/lib/verify-core.js'
import { liveVerify } from '@/lib/rpc-client.js'

type Check = { name: string; status: string; detail: string }
type Snapshot = any

const fmt = (n: number | string) => Number(n).toLocaleString('en-US')
const shortAddr = (a?: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—')

const SECTIONS = [
  { value: 'stats', label: 'Stats' },
  { value: 'verifier', label: 'Verifier' },
  { value: 'simulator', label: 'Gate lab' },
  { value: 'deweb', label: 'DeWEB' },
  { value: 'activity', label: 'Activity' },
  { value: 'notes', label: 'Notes' },
] as const
type SectionId = (typeof SECTIONS)[number]['value']

function verdictFrom(checks: Check[]): [string, string] {
  if (checks.some((c) => c.status === 'fail'))
    return ['fail', '✕ NOT VERIFIED — at least one check failed (see above). Do not treat this circuit/processor as genuine.']
  if (checks.some((c) => c.status === 'unavailable'))
    return ['unavailable', '？ INCONCLUSIVE — some live data was unavailable. Nothing was confirmed or denied; retry the live check or re-check the snapshot.']
  if (checks.some((c) => c.status === 'unknown'))
    return ['unknown', '？ PLAUSIBLY EXISTS — format and range check out, but on-chain existence is not yet confirmed. Run the live on-chain check to confirm.']
  return ['pass', '✓ VERIFIED — all checks passed against live on-chain data.']
}

const PILL: Record<string, string> = {
  pass: 'bg-emerald-400/15 text-emerald-300',
  fail: 'bg-red-400/15 text-red-300',
  unknown: 'bg-amber-400/15 text-amber-300',
  unavailable: 'bg-white/10 text-neutral-300',
}
const VERDICT: Record<string, string> = {
  pass: 'bg-emerald-400/12 text-emerald-200',
  fail: 'bg-red-400/12 text-red-200',
  unknown: 'bg-amber-400/12 text-amber-200',
  unavailable: 'bg-white/8 text-neutral-200',
}

function Section({
  id,
  title,
  titleNote,
  children,
}: {
  id: SectionId
  title: string
  titleNote?: string
  children: React.ReactNode
}) {
  return (
    <section id={id} className="scroll-mt-24">
      <GlassCard tint={0.52} blur={4} className="rounded-[28px] p-6 sm:p-8">
        <h2 className="text-xl font-semibold tracking-tight text-white">
          {title}
          {titleNote ? <span className="ml-2 text-[13px] font-normal text-neutral-400">{titleNote}</span> : null}
        </h2>
        {children}
      </GlassCard>
    </section>
  )
}

function Hint({ children }: { children: React.ReactNode }) {
  return <p className="mt-1.5 text-[13.5px] leading-relaxed text-neutral-300/90">{children}</p>
}

function Mono({ children }: { children: React.ReactNode }) {
  return <span className="font-mono text-[0.92em] text-sky-200">{children}</span>
}

function StatCard({ n, label, sub, small }: { n: React.ReactNode; label: string; sub: React.ReactNode; small?: boolean }) {
  return (
    <GlassCard tint={0.42} blur={3} className="rounded-3xl p-4">
      <div className={small ? 'break-all font-mono text-[15px] font-semibold text-white' : 'text-[28px] font-bold tracking-tight text-white'}>
        {n}
      </div>
      <div className="mt-0.5 text-[11.5px] font-medium tracking-[0.08em] text-neutral-400 uppercase">{label}</div>
      <div className="mt-1.5 text-[12.5px] leading-snug break-all text-neutral-300/85">{sub}</div>
    </GlassCard>
  )
}

const TH = 'px-2 py-2 text-left text-[11.5px] font-medium tracking-[0.08em] text-neutral-400 uppercase'
const TD = 'px-2 py-2 align-top break-all text-neutral-200'

export default function App() {
  const [snapshot, setSnapshot] = useState<Snapshot>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [active, setActive] = useState<SectionId>('stats')
  const [ref, setRef] = useState('1.0')
  const [checks, setChecks] = useState<Check[]>([])
  const [verdict, setVerdict] = useState<[string, string] | null>(null)
  const [liveBusy, setLiveBusy] = useState(false)
  const [refreshBusy, setRefreshBusy] = useState(false)
  const [refreshStatus, setRefreshStatus] = useState('')
  const [dewebFilter, setDewebFilter] = useState('')
  const [andA, setAndA] = useState(false)
  const [andB, setAndB] = useState(false)
  const [haA, setHaA] = useState(false)
  const [haB, setHaB] = useState(false)
  const snapshotRef = useRef<Snapshot>(null)
  snapshotRef.current = snapshot

  const runVerify = useCallback(async (live: boolean, value?: string) => {
    const snap = snapshotRef.current
    if (!snap) return
    const parsed = parseReference(value ?? ref)
    if (!parsed.ok) {
      setChecks([{ name: 'Format', status: 'fail', detail: parsed.error }])
      setVerdict(['fail', '✕ Invalid reference — fix the format and try again.'])
      return
    }
    const base: Check[] = rangeCheck(parsed, snap)
    setChecks(base)
    setVerdict(verdictFrom(base))
    if (!live) return
    setLiveBusy(true)
    try {
      const result = await liveVerify(parsed, snap)
      const all = [...base, ...result.checks]
      setChecks(all)
      const [status, text] = verdictFrom(all)
      setVerdict([status, text + (result.endpoint ? ` (via ${result.endpoint}, block ${result.blockNumber})` : '')])
    } finally {
      setLiveBusy(false)
    }
  }, [ref])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch('data/snapshot.json')
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = await res.json()
        if (cancelled) return
        setSnapshot(data)
        snapshotRef.current = data
        // Pre-fill a real example so the first screen is never empty.
        void runVerify(false, '1.0')
      } catch (e: any) {
        if (!cancelled)
          setLoadError(
            `Snapshot could not be loaded (${e.message}). Serve this folder over HTTP (e.g. python3 -m http.server) — ES modules and fetch do not work from file://.`,
          )
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Highlight the nav tab for the section in view.
  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(e.target.id as SectionId)
      },
      { rootMargin: '-30% 0px -60% 0px' },
    )
    for (const s of SECTIONS) {
      const el = document.getElementById(s.value)
      if (el) io.observe(el)
    }
    return () => io.disconnect()
  }, [snapshot])

  const refreshLive = async () => {
    setRefreshBusy(true)
    setRefreshStatus('Fetching tapeout.work…')
    try {
      const res = await fetch(TAPEOUT_WORK_CHAINS_API)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      const xl = data.chains.find((c: any) => c.key === 'xlayer')
      if (!xl) throw new Error('X Layer entry missing from API response')
      setSnapshot((prev: Snapshot) => ({
        ...prev,
        xlayer: {
          ...prev.xlayer,
          processor_count: xl.processor_count,
          circuit_count: xl.circuit_count,
          processors_with_circuits: xl.processors_with_circuits,
          read_at: xl.read_at,
        },
      }))
      setRefreshStatus(`✓ Live: ${fmt(xl.processor_count)} processors / ${fmt(xl.circuit_count)} circuits (read ${xl.read_at}).`)
    } catch (e: any) {
      setRefreshStatus(`Live refresh unavailable (${e.message}) — showing the dated snapshot instead.`)
    } finally {
      setRefreshBusy(false)
    }
  }

  const dewebSites = useMemo(() => {
    if (!snapshot) return []
    const q = dewebFilter.trim().toLowerCase()
    return snapshot.site_index_bsc.sites.filter(
      (s: any) =>
        !q ||
        [s.name, s.title, String(s.processor_number), String(s.circuit_id), s.holder, s.category]
          .join(' ')
          .toLowerCase()
          .includes(q),
    )
  }, [snapshot, dewebFilter])

  const xl = snapshot?.xlayer
  const dewebCounts = snapshot?.site_index_bsc?.counts
  const rows: [number, number][] = [
    [0, 0],
    [0, 1],
    [1, 0],
    [1, 1],
  ]
  const andOut = andFromNand(andA, andB) ? 1 : 0
  const ha = halfAdder(haA, haB)

  const chips: [string, string][] = [
    ['1.0', '1.0 — Genesis CPU circuit 1'],
    ['4339.0', '4339.0'],
    ['0', '0 — processor 0'],
    ['0x1f09daefa827f02cbb40967cc91b259763760761', 'factory address'],
    ['1.99999', '1.99999 — invalid processor'],
  ]

  return (
    <div className="min-h-screen">
      <div className="aurora" aria-hidden />

      {/* Sticky glass nav */}
      <div className="sticky top-3 z-50 mx-auto flex max-w-[1060px] items-center justify-between gap-3 px-4">
        <GlassCard tint={0.45} blur={5} className="flex items-center gap-3 rounded-full py-2 pr-5 pl-5">
          <span className="text-[15px] font-bold tracking-tight whitespace-nowrap text-white">
            TapeOut <span className="text-sky-300">X-Ray</span>
          </span>
          <span className="hidden text-[11px] font-semibold tracking-[0.14em] text-emerald-300 uppercase sm:inline">Read-only</span>
        </GlassCard>
        <div className="hidden md:block">
          <GlassTabs
            aria-label="Sections"
            options={SECTIONS}
            value={active}
            onValueChange={(v) => {
              setActive(v)
              document.getElementById(v)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }}
          />
        </div>
      </div>

      <header className="mx-auto max-w-[1060px] px-5 pt-12 pb-2">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <h1 className="text-[40px] leading-none font-bold tracking-tight text-white sm:text-[52px]">
            TapeOut <span className="bg-gradient-to-r from-sky-300 via-violet-300 to-teal-300 bg-clip-text text-transparent">X-Ray</span>
          </h1>
          <GlassBadge>DRAFT</GlassBadge>
        </div>
        <p className="mt-4 max-w-[760px] text-[15.5px] leading-relaxed text-neutral-200/90">
          Read-only verification &amp; analytics for the TapeOut ecosystem on <b>X&nbsp;Layer</b> (chain&nbsp;196). Verify any
          circuit or processor against live on-chain data — no wallet, no transaction, no gas, no sign-up.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-2.5">
          {[
            <>Network: <b className="text-white">X Layer · chain 196</b></>,
            <>Factory: <b className="font-mono text-white">{shortAddr(xl?.factory)}</b></>,
            <>Mode: <b className="text-white">READ-ONLY</b></>,
            <>
              Snapshot:{' '}
              <b className="text-white">
                {snapshot ? `${snapshot.snapshot_fetched_at_utc.slice(0, 19).replace('T', ' ')} UTC` : 'loading…'}
              </b>
            </>,
          ].map((content, i) => (
            <GlassCard key={i} tint={0.4} blur={3} className="rounded-full px-4 py-1.5 text-[12.5px] text-neutral-300">
              {content}
            </GlassCard>
          ))}
        </div>
      </header>

      <main className="mx-auto flex max-w-[1060px] flex-col gap-5 px-5 py-6">
        <Section id="stats" title="Ecosystem stats — X Layer">
          <Hint>
            Source:{' '}
            <a className="text-sky-300 hover:underline" href="https://tapeout.work/api/v1/chains" target="_blank" rel="noopener">
              tapeout.work /api/v1/chains
            </a>{' '}
            (public research API; reads the factory on-chain via <Mono>cpuCount()</Mono>, <Mono>cpuAt(i)</Mono> and each
            processor's <Mono>nextId()</Mono>). Numbers below are the live API values, or the dated build-time snapshot when
            offline.
          </Hint>
          <p className="mt-3 text-[13px] text-neutral-300/90">
            {loadError ? (
              loadError
            ) : snapshot ? (
              <>
                X Layer counts read on-chain at <b className="text-white">{xl.read_at}</b> (tapeout.work). Snapshot fetched{' '}
                <b className="text-white">{snapshot.snapshot_fetched_at_utc}</b> UTC /{' '}
                <b className="text-white">{snapshot.snapshot_fetched_at_taipei}</b>.
              </>
            ) : (
              'Loading snapshot…'
            )}
          </p>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard n={xl ? fmt(xl.processor_count) : '—'} label="Processors" sub="ERC-721 processor contracts registered by the factory" />
            <StatCard n={xl ? fmt(xl.circuit_count) : '—'} label="Circuits" sub="Circuit NFTs minted across all X Layer processors" />
            <StatCard
              n={xl ? fmt(xl.processors_with_circuits) : '—'}
              label="Processors with circuits"
              sub={xl ? `${Math.round((xl.processors_with_circuits / xl.processor_count) * 100)}% of processors have ≥1 circuit` : '—'}
            />
            <StatCard
              small
              n={xl?.factory ?? '—'}
              label="Factory contract"
              sub={
                <a className="text-sky-300 hover:underline" href={xl?.factory_url ?? '#'} target="_blank" rel="noopener">
                  View on OKLink ↗
                </a>
              }
            />
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <GlassButton material="tinted" className="bg-[#1f6feb]/85 text-white" disabled={refreshBusy || !snapshot} onClick={refreshLive}>
              {refreshBusy ? 'Refreshing…' : 'Refresh live counts'}
            </GlassButton>
            <span className="text-[13px] text-neutral-300/90">{refreshStatus}</span>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard n={snapshot ? fmt(snapshot.bsc.processor_count) : '—'} label="BNB Smart Chain processors" sub="Reference data — TapeOut also lives on BSC (PoD mining is BSC-only)" />
            <StatCard n={snapshot ? fmt(snapshot.bsc.circuit_count) : '—'} label="BNB Smart Chain circuits" sub="Reference data, same source" />
            <StatCard n={snapshot ? fmt(snapshot.base.processor_count) : '—'} label="Base processors" sub="Reference data, same source" />
            <StatCard n={snapshot ? fmt(snapshot.base.circuit_count) : '—'} label="Base circuits" sub="Reference data, same source" />
          </div>
        </Section>

        <Section id="verifier" title="Circuit / processor verifier">
          <Hint>
            Enter a circuit as <Mono>circuit.processor</Mono> (e.g. <Mono>4339.0</Mono> — circuit 4339 on processor 0, the
            Genesis CPU), a processor number (e.g. <Mono>0</Mono>), or a contract address (e.g. the factory). Step 1 checks
            the format and the range against live totals. Step 2 (optional, runs in <i>your</i> browser) reads the chain
            directly via public X Layer RPC — read-only <Mono>eth_call</Mono>s only.
          </Hint>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <GlassInput
              size="lg"
              className="min-w-[260px] flex-1 font-mono"
              placeholder="e.g. 4339.0  ·  1.0  ·  0  ·  0x1f09…"
              autoComplete="off"
              spellCheck={false}
              value={ref}
              onValueChange={(v: string) => setRef(v)}
              onKeyDown={(e: React.KeyboardEvent) => {
                if (e.key === 'Enter') void runVerify(false)
              }}
            />
            <GlassButton material="tinted" size="lg" className="bg-[#1f6feb]/85 text-white" disabled={!snapshot} onClick={() => void runVerify(false)}>
              Verify (snapshot)
            </GlassButton>
            <GlassButton size="lg" disabled={!snapshot || liveBusy} onClick={() => void runVerify(true)}>
              {liveBusy ? 'Reading chain…' : 'Run live on-chain check'}
            </GlassButton>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="text-[13px] text-neutral-400">Try:</span>
            {chips.map(([value, label]) => (
              <GlassButton
                key={value}
                size="sm"
                onClick={() => {
                  setRef(value)
                  void runVerify(false, value)
                }}
              >
                {label}
              </GlassButton>
            ))}
          </div>
          {checks.length > 0 && (
            <ul className="mt-5">
              {checks.map((c, i) => (
                <li key={i} className="border-t border-white/10 py-3 first:border-t-0">
                  <span className={`mr-2.5 inline-block rounded-full px-2.5 py-0.5 text-[11.5px] font-bold ${PILL[c.status] ?? PILL.unavailable}`}>
                    {c.status.toUpperCase()}
                  </span>
                  <b className="text-white">{c.name}</b>
                  <div className="mt-1 text-[13.5px] leading-relaxed text-neutral-300/90">{c.detail}</div>
                </li>
              ))}
            </ul>
          )}
          {verdict && (
            <div className={`mt-4 rounded-2xl px-4 py-3.5 text-[14.5px] font-semibold ${VERDICT[verdict[0]] ?? VERDICT.unavailable}`}>
              {verdict[1]}
            </div>
          )}
          <div className="mt-5 rounded-2xl border-l-[3px] border-amber-400/80 bg-white/5 px-4 py-3 text-[13.5px] leading-relaxed text-neutral-300/90">
            <b className="text-white">What “unknown” means:</b> the public API publishes chain totals only — not per-processor
            circuit counts. A circuit is <i>confirmed</i> only when the live check reads <Mono>nextId()</Mono> and{' '}
            <Mono>ownerOf()</Mono> on-chain. If the live RPC is unreachable from your browser, the tool says “unavailable” —
            it never invents a yes or a no.
          </div>
        </Section>

        <Section id="simulator" title="Gate lab — how TapeOut circuits compute (local simulation)">
          <Hint>
            TapeOut's atomic units are <b>NAND</b> gates and <b>LATCH</b>es. This panel evaluates small circuits built only
            from NANDs, <b>entirely in your browser, off-chain</b>. It is a teaching demo of the gate model — it does{' '}
            <i>not</i> evaluate any on-chain circuit.
          </Hint>

          <h3 className="mt-6 text-[15px] font-semibold text-white">
            AND from NANDs — <Mono>AND(a,b) = NAND(NAND(a,b), NAND(a,b))</Mono>
          </h3>
          <div className="mt-3 flex flex-wrap items-center gap-6">
            <Switch label={`a = ${andA ? 1 : 0}`} checked={andA} onChange={setAndA} color="#38bdf8" />
            <Switch label={`b = ${andB ? 1 : 0}`} checked={andB} onChange={setAndB} color="#a78bfa" />
            <span className="text-[15px] text-neutral-200">
              → AND = <b className="font-mono text-xl text-white">{andOut}</b>
            </span>
          </div>
          <table className="mt-3 w-full border-collapse text-[13.5px]">
            <thead>
              <tr className="border-b border-white/10">
                <th className={TH}>a</th>
                <th className={TH}>b</th>
                <th className={TH}>AND(a,b) via NANDs</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([a, b]) => (
                <tr key={`${a}${b}`} className={`border-b border-white/5 ${a === Number(andA) && b === Number(andB) ? 'bg-sky-400/10' : ''}`}>
                  <td className={TD}>{a}</td>
                  <td className={TD}>{b}</td>
                  <td className={TD}>
                    <b className="text-white">{andFromNand(!!a, !!b) ? 1 : 0}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3 className="mt-7 text-[15px] font-semibold text-white">Half-adder from NANDs only — sum = a XOR b, carry = a AND b</h3>
          <div className="mt-3 flex flex-wrap items-center gap-6">
            <Switch label={`a = ${haA ? 1 : 0}`} checked={haA} onChange={setHaA} color="#34d399" />
            <Switch label={`b = ${haB ? 1 : 0}`} checked={haB} onChange={setHaB} color="#f472b6" />
            <span className="text-[15px] text-neutral-200">
              → sum = <b className="font-mono text-xl text-white">{ha.sum ? 1 : 0}</b>, carry ={' '}
              <b className="font-mono text-xl text-white">{ha.carry ? 1 : 0}</b>
            </span>
          </div>
          <table className="mt-3 w-full border-collapse text-[13.5px]">
            <thead>
              <tr className="border-b border-white/10">
                <th className={TH}>a</th>
                <th className={TH}>b</th>
                <th className={TH}>sum</th>
                <th className={TH}>carry</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([a, b]) => {
                const r = halfAdder(!!a, !!b)
                return (
                  <tr key={`${a}${b}`} className={`border-b border-white/5 ${a === Number(haA) && b === Number(haB) ? 'bg-emerald-400/10' : ''}`}>
                    <td className={TD}>{a}</td>
                    <td className={TD}>{b}</td>
                    <td className={TD}>
                      <b className="text-white">{r.sum ? 1 : 0}</b>
                    </td>
                    <td className={TD}>
                      <b className="text-white">{r.carry ? 1 : 0}</b>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </Section>

        <Section id="deweb" title="DeWEB site index" titleNote="— BNB Smart Chain data, clearly labelled">
          <Hint>
            On-chain websites live inside circuit containers (ERC-6551). The public index below comes from{' '}
            <a className="text-sky-300 hover:underline" href="https://tapeout.work/api/v1/site-index" target="_blank" rel="noopener">
              tapeout.work /api/v1/site-index
            </a>
            , which currently reads <b>BNB Smart Chain only</b> — it is shown here as reference data for the wider TapeOut
            ecosystem, <b>not</b> as X Layer data. X Layer DeWEB sites are not yet covered by that API; the verifier above is
            the X Layer check.
          </Hint>
          <p className="mt-3 text-[13px] text-neutral-300/90">
            {dewebCounts ? (
              <>
                <b className="text-white">{dewebCounts.sites}</b> sites indexed · <b className="text-white">{dewebCounts.builders}</b>{' '}
                builders · domain live: <b className="text-white">{dewebCounts.expiry.live}</b>, lapsed:{' '}
                <b className="text-white">{dewebCounts.expiry.lapsed}</b>, never paid:{' '}
                <b className="text-white">{dewebCounts.expiry.never_paid}</b> · holder verified on-chain for all{' '}
                <b className="text-white">{dewebCounts.holder_read}</b> sites · showing <b className="text-white">{dewebSites.length}</b>
              </>
            ) : (
              'Loading…'
            )}
          </p>
          <div className="mt-3">
            <GlassInput
              className="w-full"
              placeholder="Filter by name, processor, holder…"
              value={dewebFilter}
              onValueChange={(v: string) => setDewebFilter(v)}
            />
          </div>
          <div className="glass-scroll mt-3 max-h-[420px] overflow-auto">
            <table className="w-full border-collapse text-[13.5px]">
              <thead className="sticky top-0 bg-[#101828]/80 backdrop-blur">
                <tr className="border-b border-white/10">
                  <th className={TH}>Site</th>
                  <th className={TH}>Processor · circuit</th>
                  <th className={TH}>Holder</th>
                  <th className={TH}>Domain paid until</th>
                  <th className={TH}>Status</th>
                </tr>
              </thead>
              <tbody>
                {dewebSites.map((s: any) => (
                  <tr key={s.name} className="border-b border-white/5">
                    <td className={TD}>
                      <b className="text-white">{s.name}</b>
                      {s.title ? (
                        <>
                          <br />
                          <span className="text-neutral-400">{s.title}</span>
                        </>
                      ) : null}
                      <br />
                      <span className="text-neutral-400">
                        {s.category ?? ''}
                        {s.holder_matches_listing === false ? ' · ⚠ holder mismatch' : ''}
                        {s.token_matches_name === false ? ' · ⚠ name/token mismatch' : ''}
                      </span>
                    </td>
                    <td className={`${TD} font-mono`}>
                      {s.processor_number} · {s.circuit_id}
                    </td>
                    <td className={`${TD} font-mono`}>{shortAddr(s.holder)}</td>
                    <td className={TD}>{s.paid_until_iso ? s.paid_until_iso.slice(0, 10) : '—'}</td>
                    <td className={TD}>{s.expiry === 'live' ? '🟢 live' : s.expiry === 'lapsed' ? '🟠 lapsed' : '⚪ never paid'}</td>
                  </tr>
                ))}
                {snapshot && dewebSites.length === 0 && (
                  <tr>
                    <td className={TD} colSpan={5}>
                      No sites match this filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Section>

        <Section id="activity" title="Recent activity" titleNote="— BNB Smart Chain, 7 days">
          <Hint>
            From{' '}
            <a className="text-sky-300 hover:underline" href="https://tapeout.work/api/v1/daily-activity" target="_blank" rel="noopener">
              tapeout.work /api/v1/daily-activity
            </a>
            . X Layer daily activity is not published by this API yet — another gap this tool surfaces rather than fills with
            guesses.
          </Hint>
          <table className="mt-3 w-full border-collapse text-[13.5px]">
            <thead>
              <tr className="border-b border-white/10">
                <th className={TH}>Day (Asia/Shanghai)</th>
                <th className={TH}>New processors</th>
                <th className={TH}>New circuits</th>
                <th className={TH}>Minting processors</th>
                <th className={TH}>Active creators</th>
              </tr>
            </thead>
            <tbody>
              {(snapshot?.daily_activity_bsc?.buckets ?? []).map((b: any) => (
                <tr key={b.bucket_start} className="border-b border-white/5">
                  <td className={TD}>{b.bucket_start}</td>
                  <td className={TD}>{b.new_processors}</td>
                  <td className={TD}>{fmt(b.circuit_delta)}</td>
                  <td className={TD}>{b.minting_processors}</td>
                  <td className={TD}>{b.active_creators}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section id="notes" title="Honesty notes — what this tool does and does not do">
          <ul className="mt-3 list-disc space-y-2.5 pl-5 text-[14px] leading-relaxed text-neutral-300/90">
            <li>
              <b className="text-white">Read-only, always.</b> The page makes GET requests to tapeout.work and, only when you
              press “Run live on-chain check”, read-only <Mono>eth_call</Mono>s from your browser to a public X Layer RPC. No
              wallet connection, no transaction, no gas, no signature is ever requested.
            </li>
            <li>
              <b className="text-white">Every number has a source and a timestamp.</b> X Layer totals come from tapeout.work's
              on-chain read (see the “read at” stamp). BSC/Base figures are labelled as reference data. Anything unavailable
              is shown as unavailable — never as zero, never invented.
            </li>
            <li>
              <b className="text-white">Known gaps (not hidden):</b> the public API does not publish per-processor circuit
              counts or X Layer DeWEB listings, so those need the live RPC check; PoD ($BEM) mining runs on BNB Chain, not X
              Layer; the TapeOut factory is upgradeable (see{' '}
              <a className="text-sky-300 hover:underline" href="https://tapeout.work/api/v1/admin-surface" target="_blank" rel="noopener">
                tapeout.work admin surface
              </a>{' '}
              for the live state).
            </li>
            <li>
              <b className="text-white">TapeOut features used:</b> X Layer factory + processor/circuit ERC-721 contracts (chain
              196), tapeout.work public research API, DeWEB container model (site index), NAND/LATCH gate model (gate lab).
            </li>
          </ul>
        </Section>
      </main>

      <footer className="mx-auto max-w-[1060px] px-5 pt-2 pb-12 text-[13px] leading-relaxed text-neutral-400">
        <p>
          TapeOut X-Ray — a developer tool for the OKX X Layer TapeOut Accelerate hackathon. Built 2026-12-04/05, read-only by
          design. Data sources:{' '}
          <a className="text-sky-300 hover:underline" href="https://tapeout.work/" target="_blank" rel="noopener">
            tapeout.work
          </a>{' '}
          public API ·{' '}
          <a className="text-sky-300 hover:underline" href="https://tapeout.net/" target="_blank" rel="noopener">
            tapeout.net
          </a>{' '}
          ·{' '}
          <a className="text-sky-300 hover:underline" href="https://web3.okx.com/xlayer/build-x-series" target="_blank" rel="noopener">
            Build X official page
          </a>
          . Not affiliated with OKX, X Layer or TapeOut. No data leaves your browser except the public GET/RPC reads described
          above.
        </p>
        <p className="mt-2">
          {snapshot
            ? `Snapshot fetched ${snapshot.snapshot_fetched_at_utc} (UTC) / ${snapshot.snapshot_fetched_at_taipei}; X Layer on-chain read at ${xl.read_at}. Chain scope: X Layer counts are live on-chain reads; DeWEB / activity tables are BNB Smart Chain reference data (see section notes).`
            : 'Snapshot: loading…'}
        </p>
        <p className="mt-2 text-neutral-500">
          Liquid-glass draft redesign — UI components from bilalgursen/liquid-glass (MIT). Draft only; the live page is unchanged.
        </p>
      </footer>
    </div>
  )
}
