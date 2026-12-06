// TapeOut X-Ray — liquid-glass edition.
//
// Same content, data and read-only logic as the live page
// (https://sakurc.github.io/tapeout-xray/); only the visual/interaction
// layer changed, rebuilt on bilalgursen/liquid-glass components.
// Layout follows the kit's own rules (docs/layout): panels are plain
// elements, glass is for the controls; one height per control row;
// icons for actions, words for choices; 8px+ between glass buttons.
// Data flow (all read-only):
//   1. data/snapshot.json (same-origin, dated build-time fetch of tapeout.work)
//   2. Optional "Refresh live counts": GET https://tapeout.work/api/v1/chains
//   3. Optional "Run live on-chain check": read-only eth_call POSTs from THIS
//      BROWSER to a public X Layer RPC (see lib/rpc-client.js).
// No wallet, no transaction, no signing, no account, no tracking.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  AlertCircleIcon,
  ArrowUpRight01Icon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  HelpCircleIcon,
  RefreshIcon,
  Search01Icon,
  Shield01Icon,
} from '@hugeicons/core-free-icons'
import { GlassActionButton } from '@/components/liquid-glass/glass-action-button'
import { GlassButton } from '@/components/liquid-glass/glass-button'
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
    return ['fail', 'NOT VERIFIED — at least one check failed (see above). Do not treat this circuit/processor as genuine.']
  if (checks.some((c) => c.status === 'unavailable'))
    return ['unavailable', 'INCONCLUSIVE — some live data was unavailable. Nothing was confirmed or denied; retry the live check or re-check the snapshot.']
  if (checks.some((c) => c.status === 'unknown'))
    return ['unknown', 'PLAUSIBLY EXISTS — format and range check out, but on-chain existence is not yet confirmed. Run the live on-chain check to confirm.']
  return ['pass', 'VERIFIED — all checks passed against live on-chain data.']
}

const STATUS: Record<string, { pill: string; dot: string }> = {
  pass: { pill: 'bg-emerald-400/12 text-emerald-300', dot: 'bg-emerald-400' },
  fail: { pill: 'bg-red-400/12 text-red-300', dot: 'bg-red-400' },
  unknown: { pill: 'bg-amber-400/12 text-amber-300', dot: 'bg-amber-400' },
  unavailable: { pill: 'bg-white/8 text-neutral-300', dot: 'bg-neutral-400' },
}
const VERDICT: Record<string, { box: string; icon: typeof CheckmarkCircle02Icon }> = {
  pass: { box: 'border-emerald-400/25 bg-emerald-400/[0.07] text-emerald-100', icon: CheckmarkCircle02Icon },
  fail: { box: 'border-red-400/25 bg-red-400/[0.07] text-red-100', icon: CancelCircleIcon },
  unknown: { box: 'border-amber-400/25 bg-amber-400/[0.07] text-amber-100', icon: HelpCircleIcon },
  unavailable: { box: 'border-white/12 bg-white/[0.04] text-neutral-100', icon: AlertCircleIcon },
}

function Section({
  id,
  eyebrow,
  title,
  titleNote,
  action,
  children,
}: {
  id: SectionId
  eyebrow: string
  title: string
  titleNote?: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section id={id} className="scroll-mt-36 md:scroll-mt-28">
      <div className="panel rounded-[28px] p-6 sm:p-9">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold tracking-[0.18em] text-neutral-500 uppercase">{eyebrow}</p>
            <h2 className="mt-1.5 text-[22px] font-semibold tracking-[-0.015em] text-white sm:text-[24px]">
              {title}
              {titleNote ? <span className="ml-2.5 text-[13px] font-normal tracking-normal text-neutral-500">{titleNote}</span> : null}
            </h2>
          </div>
          {action}
        </div>
        {children}
      </div>
    </section>
  )
}

function Hint({ children }: { children: React.ReactNode }) {
  return <p className="mt-2.5 max-w-[820px] text-[14px] leading-[1.65] text-neutral-400">{children}</p>
}

function Mono({ children }: { children: React.ReactNode }) {
  return <span className="font-mono text-[0.92em] text-sky-300/90">{children}</span>
}

function ExtLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a className="text-sky-300 transition-colors hover:text-sky-200 hover:underline" href={href} target="_blank" rel="noopener">
      {children}
    </a>
  )
}

function Stat({ n, label, sub, small, quiet }: { n: React.ReactNode; label: string; sub: React.ReactNode; small?: boolean; quiet?: boolean }) {
  return (
    <div className="min-w-0">
      <div
        className={
          small
            ? 'font-mono text-[13.5px] leading-snug font-medium break-all text-white'
            : `${quiet ? 'text-[26px]' : 'text-[34px]'} leading-none font-semibold tracking-[-0.02em] text-white tabular-nums`
        }
      >
        {n}
      </div>
      <div className="mt-2 text-[11px] font-semibold tracking-[0.14em] text-neutral-500 uppercase">{label}</div>
      <div className="mt-1.5 text-[12.5px] leading-relaxed text-neutral-400">{sub}</div>
    </div>
  )
}

const TH = 'px-3 py-2.5 text-left text-[11px] font-semibold tracking-[0.13em] text-neutral-500 uppercase first:pl-0 last:pr-0'
const TD = 'px-3 py-2.5 align-top text-neutral-300 first:pl-0 last:pr-0'

function TruthTable({
  head,
  rows,
  current,
  render,
}: {
  head: string[]
  rows: [number, number][]
  current: [number, number]
  render: (a: number, b: number) => React.ReactNode
}) {
  return (
    <table className="w-full border-collapse text-[13.5px] tabular-nums">
      <thead>
        <tr className="border-b border-white/[0.08]">
          {head.map((h) => (
            <th key={h} className={TH}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([a, b]) => {
          const active = a === current[0] && b === current[1]
          return (
            <tr key={`${a}${b}`} className={`border-b border-white/[0.04] transition-colors ${active ? 'bg-sky-400/[0.08]' : ''}`}>
              <td className={`${TD} font-mono ${active ? 'text-white' : ''}`}>{a}</td>
              <td className={`${TD} font-mono ${active ? 'text-white' : ''}`}>{b}</td>
              {render(a, b)}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

export default function App() {
  // Docs' own pattern: small segments on a narrow phone so they fit.
  const narrow = useSyncExternalStore(
    (change) => {
      const q = matchMedia('(max-width: 767px)')
      q.addEventListener('change', change)
      return () => q.removeEventListener('change', change)
    },
    () => matchMedia('(max-width: 767px)').matches,
    () => false,
  )
  const [snapshot, setSnapshot] = useState<Snapshot>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [active, setActive] = useState<SectionId>('stats')
  const [ref, setRef] = useState('1.0')
  const [checks, setChecks] = useState<Check[]>([])
  const [verdict, setVerdict] = useState<[string, string] | null>(null)
  const [refreshStatus, setRefreshStatus] = useState('')
  const [dewebFilter, setDewebFilter] = useState('')
  const [andA, setAndA] = useState(false)
  const [andB, setAndB] = useState(false)
  const [haA, setHaA] = useState(false)
  const [haB, setHaB] = useState(false)
  const snapshotRef = useRef<Snapshot>(null)
  const tabsScrollRef = useRef<HTMLDivElement>(null)
  snapshotRef.current = snapshot

  const runVerify = useCallback(
    async (live: boolean, value?: string) => {
      const snap = snapshotRef.current
      if (!snap) return
      const parsed = parseReference(value ?? ref)
      if (!parsed.ok) {
        setChecks([{ name: 'Format', status: 'fail', detail: parsed.error }])
        setVerdict(['fail', 'Invalid reference — fix the format and try again.'])
        return
      }
      const base: Check[] = rangeCheck(parsed, snap)
      setChecks(base)
      setVerdict(verdictFrom(base))
      if (!live) return
      const result = await liveVerify(parsed, snap)
      const all = [...base, ...result.checks]
      setChecks(all)
      const [status, text] = verdictFrom(all)
      setVerdict([status, text + (result.endpoint ? ` (via ${result.endpoint}, block ${result.blockNumber})` : '')])
      // Signal the action button's error state only when the chain could not
      // be read at all; a completed check that fails is still a success here.
      if (status === 'unavailable') throw new Error('live RPC unavailable')
    },
    [ref],
  )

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

  useEffect(() => {
    const box = tabsScrollRef.current
    const el = box?.querySelector('[aria-checked="true"]') as HTMLElement | null
    if (!box || !el || box.scrollWidth <= box.clientWidth) return
    box.scrollTo({ left: el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2, behavior: 'smooth' })
  }, [active])

  const refreshLive = async () => {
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
      setRefreshStatus(`Live: ${fmt(xl.processor_count)} processors / ${fmt(xl.circuit_count)} circuits (read ${xl.read_at}).`)
    } catch (e: any) {
      setRefreshStatus(`Live refresh unavailable (${e.message}) — showing the dated snapshot instead.`)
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

  const verdictStyle = verdict ? (VERDICT[verdict[0]] ?? VERDICT.unavailable) : null
  const VerdictIcon = verdictStyle?.icon

  return (
    <div className="min-h-screen">
      <div className="backdrop" aria-hidden />

      {/* Floating glass navigation: brand and status stay plain, the
          section switcher is the glass. */}
      <div className="sticky top-3 z-50 mx-auto max-w-[1120px] px-4 sm:top-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[28px] border border-white/[0.07] bg-black/45 px-3 py-2 shadow-[0_18px_50px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl md:rounded-full md:px-4">
          <a href="#top" className="flex shrink-0 items-center gap-2.5 text-[15px] font-semibold tracking-[-0.01em] text-white">
            <span className="grid size-7 place-items-center rounded-[9px] bg-white/[0.08] ring-1 ring-white/12">
              <HugeiconsIcon icon={Shield01Icon} className="size-4 text-sky-300" />
            </span>
            TapeOut&nbsp;X-Ray
          </a>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[11px] font-semibold tracking-[0.14em] text-emerald-300 uppercase md:order-3">
            <span className="size-1.5 rounded-full bg-emerald-400" />
            Read-only
          </span>
          <div ref={tabsScrollRef} className="no-scrollbar order-3 w-full overflow-x-auto py-1 [mask-image:linear-gradient(90deg,black_92%,transparent)] md:order-2 md:w-auto md:[mask-image:none]">
            <div className="flex w-fit max-w-full justify-start md:mx-auto md:justify-center">
              <GlassTabs
                aria-label="Sections"
                size={narrow ? 'sm' : 'md'}
                options={SECTIONS}
                value={active}
                onValueChange={(v) => {
                  setActive(v)
                  document.getElementById(v)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }}
              />
            </div>
          </div>
        </div>
      </div>

      <header id="top" className="mx-auto max-w-[1120px] px-6 pt-16 pb-4 sm:pt-24">
        <p className="text-[12px] font-semibold tracking-[0.22em] text-sky-300/90 uppercase">X Layer · Chain 196</p>
        <h1 className="mt-3 text-[46px] leading-[1.02] font-semibold tracking-[-0.028em] text-white sm:text-[68px]">
          TapeOut X-Ray
        </h1>
        <p className="mt-5 max-w-[680px] text-[17px] leading-[1.6] text-neutral-400 sm:text-[19px]">
          Read-only verification &amp; analytics for the TapeOut ecosystem on <span className="text-neutral-200">X&nbsp;Layer</span>.
          Verify any circuit or processor against live on-chain data — no wallet, no transaction, no gas, no sign-up.
        </p>
        <p className="mt-6 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] text-neutral-500">
          <span>
            Factory <span className="font-mono text-neutral-300">{shortAddr(xl?.factory)}</span>
          </span>
          <span aria-hidden className="text-neutral-700">·</span>
          <span>Mode <span className="font-medium text-neutral-300">READ-ONLY</span></span>
          <span aria-hidden className="text-neutral-700">·</span>
          <span>
            Snapshot{' '}
            <span className="text-neutral-300 tabular-nums">
              {snapshot ? `${snapshot.snapshot_fetched_at_utc.slice(0, 19).replace('T', ' ')} UTC` : 'loading…'}
            </span>
          </span>
        </p>
      </header>

      <main className="mx-auto flex max-w-[1120px] flex-col gap-6 px-4 py-10 sm:gap-8 sm:px-6">
        <Section
          id="stats"
          eyebrow="Ecosystem"
          title="Ecosystem stats — X Layer"
          action={
            <GlassButton
              size="sm"
              material="tinted"
              className="bg-[#26262a] text-white"
              icon={<HugeiconsIcon icon={RefreshIcon} />} iconPosition="start"
              disabled={!snapshot}
              onClick={refreshLive}
            >
              Refresh live counts
            </GlassButton>
          }
        >
          <Hint>
            Source: <ExtLink href="https://tapeout.work/api/v1/chains">tapeout.work /api/v1/chains</ExtLink> (public research
            API; reads the factory on-chain via <Mono>cpuCount()</Mono>, <Mono>cpuAt(i)</Mono> and each processor's{' '}
            <Mono>nextId()</Mono>). Numbers below are the live API values, or the dated build-time snapshot when offline.
          </Hint>
          <p className="mt-3 text-[13px] leading-relaxed text-neutral-500">
            {loadError ? (
              loadError
            ) : snapshot ? (
              <>
                X Layer counts read on-chain at <span className="text-neutral-300">{xl.read_at}</span> (tapeout.work).
                Snapshot fetched <span className="text-neutral-300">{snapshot.snapshot_fetched_at_utc}</span> UTC /{' '}
                <span className="text-neutral-300">{snapshot.snapshot_fetched_at_taipei}</span>.
                {refreshStatus ? <span className="text-neutral-300"> {refreshStatus}</span> : null}
              </>
            ) : (
              'Loading snapshot…'
            )}
          </p>
          <div className="mt-8 grid grid-cols-2 gap-x-6 gap-y-8 lg:grid-cols-4">
            <Stat n={xl ? fmt(xl.processor_count) : '—'} label="Processors" sub="ERC-721 processor contracts registered by the factory" />
            <Stat n={xl ? fmt(xl.circuit_count) : '—'} label="Circuits" sub="Circuit NFTs minted across all X Layer processors" />
            <Stat
              n={xl ? fmt(xl.processors_with_circuits) : '—'}
              label="Processors with circuits"
              sub={xl ? `${Math.round((xl.processors_with_circuits / xl.processor_count) * 100)}% of processors have ≥1 circuit` : '—'}
            />
            <Stat
              small
              n={xl?.factory ?? '—'}
              label="Factory contract"
              sub={
                <a
                  className="inline-flex items-center gap-1 text-sky-300 transition-colors hover:text-sky-200 hover:underline"
                  href={xl?.factory_url ?? '#'}
                  target="_blank"
                  rel="noopener"
                >
                  View on OKLink
                  <HugeiconsIcon icon={ArrowUpRight01Icon} className="size-3.5" />
                </a>
              }
            />
          </div>
          <div className="mt-9 border-t border-white/[0.06] pt-7">
            <p className="text-[11px] font-semibold tracking-[0.18em] text-neutral-500 uppercase">Reference — other chains</p>
            <div className="mt-5 grid grid-cols-2 gap-x-6 gap-y-7 lg:grid-cols-4">
              <Stat quiet n={snapshot ? fmt(snapshot.bsc.processor_count) : '—'} label="BNB Smart Chain processors" sub="Reference data — TapeOut also lives on BSC (PoD mining is BSC-only)" />
              <Stat quiet n={snapshot ? fmt(snapshot.bsc.circuit_count) : '—'} label="BNB Smart Chain circuits" sub="Reference data, same source" />
              <Stat quiet n={snapshot ? fmt(snapshot.base.processor_count) : '—'} label="Base processors" sub="Reference data, same source" />
              <Stat quiet n={snapshot ? fmt(snapshot.base.circuit_count) : '—'} label="Base circuits" sub="Reference data, same source" />
            </div>
          </div>
        </Section>

        <Section id="verifier" eyebrow="Verifier" title="Circuit / processor verifier">
          <Hint>
            Enter a circuit as <Mono>circuit.processor</Mono> (e.g. <Mono>4339.0</Mono> — circuit 4339 on processor 0, the
            Genesis CPU), a processor number (e.g. <Mono>0</Mono>), or a contract address (e.g. the factory). Step 1 checks
            the format and the range against live totals. Step 2 (optional, runs in <i>your</i> browser) reads the chain
            directly via public X Layer RPC — read-only <Mono>eth_call</Mono>s only.
          </Hint>
          {/* One 48px row: input, the instant check, and the screen's one
              async action (the droplet button). */}
          <div className="mt-6 flex flex-wrap items-center gap-2.5">
            <GlassInput
              size="lg"
              material="tinted"
              className="min-w-[240px] flex-1 bg-[#1a1a1e] text-white"
              inputClassName="font-mono"
              placeholder="e.g. 4339.0  ·  1.0  ·  0  ·  0x1f09…"
              autoComplete="off"
              spellCheck={false}
              value={ref}
              onValueChange={(v: string) => setRef(v)}
              onKeyDown={(e: React.KeyboardEvent) => {
                if (e.key === 'Enter') void runVerify(false)
              }}
            />
            <GlassButton material="tinted" size="lg" className="w-full bg-[#0a6cff] text-white sm:w-auto" disabled={!snapshot} onClick={() => void runVerify(false)}>
              Verify
            </GlassButton>
            <GlassActionButton
              size="lg"
              material="tinted"
              className="w-full bg-white text-neutral-900 sm:w-auto"
              pendingLabel="Reading chain"
              successLabel="Checked"
              errorLabel="RPC unreachable — retry"
              resetAfter={3200}
              disabled={!snapshot}
              onAction={() => runVerify(true)}
            >
              Live on-chain check
            </GlassActionButton>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <span className="text-[13px] text-neutral-500">Try</span>
            {chips.map(([value, label]) => (
              <GlassButton
                key={value}
                size="sm"
                material="tinted"
                className="bg-[#1e1e21] text-neutral-200"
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
            <ul className="mt-7">
              {checks.map((c, i) => {
                const s = STATUS[c.status] ?? STATUS.unavailable
                return (
                  <li key={i} className="border-t border-white/[0.06] py-4 first:border-t-0 first:pt-1">
                    <div className="flex items-center gap-3">
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold tracking-[0.08em] ${s.pill}`}>
                        <span className={`size-1.5 rounded-full ${s.dot}`} />
                        {c.status.toUpperCase()}
                      </span>
                      <b className="text-[15px] font-semibold text-white">{c.name}</b>
                    </div>
                    <p className="mt-1.5 max-w-[820px] text-[13.5px] leading-[1.65] text-neutral-400">{c.detail}</p>
                  </li>
                )
              })}
            </ul>
          )}
          {verdict && verdictStyle && VerdictIcon && (
            <div className={`mt-5 flex items-start gap-3 rounded-2xl border px-5 py-4 ${verdictStyle.box}`}>
              <HugeiconsIcon icon={VerdictIcon} className="mt-0.5 size-5 shrink-0" />
              <p className="text-[14.5px] leading-[1.6] font-semibold">{verdict[1]}</p>
            </div>
          )}
          <div className="mt-6 rounded-2xl border border-white/[0.06] bg-black/25 px-5 py-4 text-[13.5px] leading-[1.7] text-neutral-400">
            <b className="text-neutral-200">What “unknown” means:</b> the public API publishes chain totals only — not
            per-processor circuit counts. A circuit is <i>confirmed</i> only when the live check reads <Mono>nextId()</Mono>{' '}
            and <Mono>ownerOf()</Mono> on-chain. If the live RPC is unreachable from your browser, the tool says
            “unavailable” — it never invents a yes or a no.
          </div>
        </Section>

        <Section id="simulator" eyebrow="Gate lab" title="How TapeOut circuits compute" titleNote="local simulation">
          <Hint>
            TapeOut's atomic units are <b className="text-neutral-200">NAND</b> gates and <b className="text-neutral-200">LATCH</b>es.
            This panel evaluates small circuits built only from NANDs, <b className="text-neutral-200">entirely in your browser,
            off-chain</b>. It is a teaching demo of the gate model — it does <i>not</i> evaluate any on-chain circuit.
          </Hint>

          <div className="mt-7 grid gap-4 lg:grid-cols-2">
            <div className="panel-inner rounded-[22px] p-6">
              <h3 className="text-[15px] font-semibold text-white">
                AND from NANDs
              </h3>
              <p className="mt-1 font-mono text-[12.5px] text-neutral-500">AND(a,b) = NAND(NAND(a,b), NAND(a,b))</p>
              <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-4 sm:gap-x-8">
                <Switch label="a" checked={andA} onChange={setAndA} color="#30d158" size="md" />
                <Switch label="b" checked={andB} onChange={setAndB} color="#30d158" size="md" />
                <span className="ml-auto text-[14px] text-neutral-400">
                  AND = <b className="font-mono text-[22px] font-semibold text-white tabular-nums">{andOut}</b>
                </span>
              </div>
              <div className="mt-5">
                <TruthTable
                  head={['a', 'b', 'AND(a,b) via NANDs']}
                  rows={rows}
                  current={[Number(andA), Number(andB)]}
                  render={(a, b) => (
                    <td className={`${TD} font-mono font-semibold text-white`}>{andFromNand(!!a, !!b) ? 1 : 0}</td>
                  )}
                />
              </div>
            </div>

            <div className="panel-inner rounded-[22px] p-6">
              <h3 className="text-[15px] font-semibold text-white">Half-adder from NANDs only</h3>
              <p className="mt-1 font-mono text-[12.5px] text-neutral-500">sum = a XOR b · carry = a AND b</p>
              <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-4 sm:gap-x-8">
                <Switch label="a" checked={haA} onChange={setHaA} color="#30d158" size="md" />
                <Switch label="b" checked={haB} onChange={setHaB} color="#30d158" size="md" />
                <span className="ml-auto text-[14px] text-neutral-400">
                  sum = <b className="font-mono text-[22px] font-semibold text-white tabular-nums">{ha.sum ? 1 : 0}</b>
                  <span className="mx-2 text-neutral-600">·</span>
                  carry = <b className="font-mono text-[22px] font-semibold text-white tabular-nums">{ha.carry ? 1 : 0}</b>
                </span>
              </div>
              <div className="mt-5">
                <TruthTable
                  head={['a', 'b', 'sum', 'carry']}
                  rows={rows}
                  current={[Number(haA), Number(haB)]}
                  render={(a, b) => {
                    const r = halfAdder(!!a, !!b)
                    return (
                      <>
                        <td className={`${TD} font-mono font-semibold text-white`}>{r.sum ? 1 : 0}</td>
                        <td className={`${TD} font-mono font-semibold text-white`}>{r.carry ? 1 : 0}</td>
                      </>
                    )
                  }}
                />
              </div>
            </div>
          </div>
        </Section>

        <Section id="deweb" eyebrow="DeWEB" title="DeWEB site index" titleNote="BNB Smart Chain data, clearly labelled">
          <Hint>
            On-chain websites live inside circuit containers (ERC-6551). The public index below comes from{' '}
            <ExtLink href="https://tapeout.work/api/v1/site-index">tapeout.work /api/v1/site-index</ExtLink>, which currently
            reads <b className="text-neutral-200">BNB Smart Chain only</b> — it is shown here as reference data for the wider
            TapeOut ecosystem, <b className="text-neutral-200">not</b> as X Layer data. X Layer DeWEB sites are not yet
            covered by that API; the verifier above is the X Layer check.
          </Hint>
          <p className="mt-3 text-[13px] leading-relaxed text-neutral-500">
            {dewebCounts ? (
              <>
                <span className="text-neutral-200 tabular-nums">{dewebCounts.sites}</span> sites indexed ·{' '}
                <span className="text-neutral-200 tabular-nums">{dewebCounts.builders}</span> builders · domain live:{' '}
                <span className="text-neutral-200 tabular-nums">{dewebCounts.expiry.live}</span>, lapsed:{' '}
                <span className="text-neutral-200 tabular-nums">{dewebCounts.expiry.lapsed}</span>, never paid:{' '}
                <span className="text-neutral-200 tabular-nums">{dewebCounts.expiry.never_paid}</span> · holder verified
                on-chain for all <span className="text-neutral-200 tabular-nums">{dewebCounts.holder_read}</span> sites ·
                showing <span className="text-neutral-200 tabular-nums">{dewebSites.length}</span>
              </>
            ) : (
              'Loading…'
            )}
          </p>
          <div className="mt-5">
            <GlassInput
              material="tinted"
              className="w-full bg-[#17171a] text-white"
              start={<HugeiconsIcon icon={Search01Icon} className="text-neutral-400" />}
              placeholder="Filter by name, processor, holder…"
              value={dewebFilter}
              onValueChange={(v: string) => setDewebFilter(v)}
            />
          </div>
          <div className="thin-scroll mt-4 max-h-[440px] overflow-auto">
            <table className="w-full border-collapse text-[13.5px]">
              <thead className="sticky top-0 z-10 bg-[#101013]/88 backdrop-blur-md">
                <tr className="border-b border-white/[0.08]">
                  <th className={TH}>Site</th>
                  <th className={TH}>Processor · circuit</th>
                  <th className={TH}>Holder</th>
                  <th className={TH}>Domain paid until</th>
                  <th className={TH}>Status</th>
                </tr>
              </thead>
              <tbody>
                {dewebSites.map((s: any) => (
                  <tr key={s.name} className="border-b border-white/[0.04] transition-colors hover:bg-white/[0.02]">
                    <td className={`${TD} break-all`}>
                      <b className="font-semibold text-white">{s.name}</b>
                      {s.title ? <span className="block text-neutral-500">{s.title}</span> : null}
                      <span className="block text-[12.5px] text-neutral-500">
                        {s.category ?? ''}
                        {s.holder_matches_listing === false ? ' · ⚠ holder mismatch' : ''}
                        {s.token_matches_name === false ? ' · ⚠ name/token mismatch' : ''}
                      </span>
                    </td>
                    <td className={`${TD} font-mono whitespace-nowrap tabular-nums`}>
                      {s.processor_number} · {s.circuit_id}
                    </td>
                    <td className={`${TD} font-mono whitespace-nowrap`}>{shortAddr(s.holder)}</td>
                    <td className={`${TD} whitespace-nowrap tabular-nums`}>{s.paid_until_iso ? s.paid_until_iso.slice(0, 10) : '—'}</td>
                    <td className={`${TD} whitespace-nowrap`}>
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`size-1.5 rounded-full ${
                            s.expiry === 'live' ? 'bg-emerald-400' : s.expiry === 'lapsed' ? 'bg-amber-400' : 'bg-neutral-500'
                          }`}
                        />
                        {s.expiry === 'live' ? 'live' : s.expiry === 'lapsed' ? 'lapsed' : 'never paid'}
                      </span>
                    </td>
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

        <Section id="activity" eyebrow="Activity" title="Recent activity" titleNote="BNB Smart Chain, 7 days">
          <Hint>
            From <ExtLink href="https://tapeout.work/api/v1/daily-activity">tapeout.work /api/v1/daily-activity</ExtLink>. X
            Layer daily activity is not published by this API yet — another gap this tool surfaces rather than fills with
            guesses.
          </Hint>
          <div className="thin-scroll mt-5 overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-[13.5px] tabular-nums">
              <thead>
                <tr className="border-b border-white/[0.08]">
                  <th className={TH}>Day (Asia/Shanghai)</th>
                  <th className={TH}>New processors</th>
                  <th className={TH}>New circuits</th>
                  <th className={TH}>Minting processors</th>
                  <th className={TH}>Active creators</th>
                </tr>
              </thead>
              <tbody>
                {(snapshot?.daily_activity_bsc?.buckets ?? []).map((b: any) => (
                  <tr key={b.bucket_start} className="border-b border-white/[0.04] transition-colors hover:bg-white/[0.02]">
                    <td className={`${TD} text-neutral-200`}>{b.bucket_start}</td>
                    <td className={TD}>{b.new_processors}</td>
                    <td className={TD}>{fmt(b.circuit_delta)}</td>
                    <td className={TD}>{b.minting_processors}</td>
                    <td className={TD}>{b.active_creators}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section id="notes" eyebrow="Honesty notes" title="What this tool does and does not do">
          <ul className="mt-5 space-y-4 text-[14.5px] leading-[1.7] text-neutral-400">
            <li className="flex gap-3">
              <span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-neutral-600" />
              <span>
                <b className="font-semibold text-neutral-100">Read-only, always.</b> The page makes GET requests to
                tapeout.work and, only when you press “Live on-chain check”, read-only <Mono>eth_call</Mono>s from your
                browser to a public X Layer RPC. No wallet connection, no transaction, no gas, no signature is ever
                requested.
              </span>
            </li>
            <li className="flex gap-3">
              <span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-neutral-600" />
              <span>
                <b className="font-semibold text-neutral-100">Every number has a source and a timestamp.</b> X Layer totals
                come from tapeout.work's on-chain read (see the “read at” stamp). BSC/Base figures are labelled as reference
                data. Anything unavailable is shown as unavailable — never as zero, never invented.
              </span>
            </li>
            <li className="flex gap-3">
              <span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-neutral-600" />
              <span>
                <b className="font-semibold text-neutral-100">Known gaps (not hidden):</b> the public API does not publish
                per-processor circuit counts or X Layer DeWEB listings, so those need the live RPC check; PoD ($BEM) mining
                runs on BNB Chain, not X Layer; the TapeOut factory is upgradeable (see{' '}
                <ExtLink href="https://tapeout.work/api/v1/admin-surface">tapeout.work admin surface</ExtLink> for the live
                state).
              </span>
            </li>
            <li className="flex gap-3">
              <span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-neutral-600" />
              <span>
                <b className="font-semibold text-neutral-100">TapeOut features used:</b> X Layer factory + processor/circuit
                ERC-721 contracts (chain 196), tapeout.work public research API, DeWEB container model (site index),
                NAND/LATCH gate model (gate lab).
              </span>
            </li>
          </ul>
        </Section>
      </main>

      <footer className="mx-auto max-w-[1120px] px-6 pt-4 pb-14">
        <div className="border-t border-white/[0.06] pt-7 text-[13px] leading-[1.7] text-neutral-500">
          <p>
            TapeOut X-Ray — a developer tool for the OKX X Layer TapeOut Accelerate hackathon. Built 2026-12-04/05, read-only
            by design. Data sources: <ExtLink href="https://tapeout.work/">tapeout.work</ExtLink> public API ·{' '}
            <ExtLink href="https://tapeout.net/">tapeout.net</ExtLink> ·{' '}
            <ExtLink href="https://web3.okx.com/xlayer/build-x-series">Build X official page</ExtLink>. Not affiliated with OKX,
            X Layer or TapeOut. No data leaves your browser except the public GET/RPC reads described above.
          </p>
          <p className="mt-2.5">
            {snapshot
              ? `Snapshot fetched ${snapshot.snapshot_fetched_at_utc} (UTC) / ${snapshot.snapshot_fetched_at_taipei}; X Layer on-chain read at ${xl.read_at}. Chain scope: X Layer counts are live on-chain reads; DeWEB / activity tables are BNB Smart Chain reference data (see section notes).`
              : 'Snapshot: loading…'}
          </p>
          <p className="mt-2.5 text-neutral-600">
            Liquid-glass edition — UI components from bilalgursen/liquid-glass (MIT). The original page is unchanged.
          </p>
        </div>
      </footer>
    </div>
  )
}
