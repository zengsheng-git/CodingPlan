import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, LineChart, Trash2 } from 'lucide-react'
import { useHistoryStore } from '@/store/historyStore'
import { cn } from '@/lib/format'

/**
 * DeepSeek 余额趋势曲线。
 * 数据来自 historyStore 里每次查询成功后自动记录的余额快照,
 * 纯 SVG 手绘折线图, 不引入第三方图表库。
 */

type RangeKey = '24h' | '7d' | 'm1' | 'm2' | 'm3' | 'm6' | 'y1' | 'all'

/** 月份按 30 天近似, 半年 182 天, 一年 365 天 */
const RANGE_MS: Record<Exclude<RangeKey, 'all'>, number> = {
  '24h': 24 * 3600_000,
  '7d': 7 * 24 * 3600_000,
  m1: 30 * 24 * 3600_000,
  m2: 60 * 24 * 3600_000,
  m3: 90 * 24 * 3600_000,
  m6: 182 * 24 * 3600_000,
  y1: 365 * 24 * 3600_000,
}

const RANGE_LABEL: Record<RangeKey, string> = {
  '24h': '24小时',
  '7d': '7天',
  m1: '1个月',
  m2: '2个月',
  m3: '3个月',
  m6: '半年',
  y1: '1年',
  all: '全部',
}

const RANGE_ORDER: RangeKey[] = ['24h', '7d', 'm1', 'm2', 'm3', 'm6', 'y1', 'all']

const CHART_H = 220
const PAD = { top: 16, right: 18, bottom: 26, left: 54 }

/** 每种货币一条线; CNY 主色青, USD 副色紫 */
const CURRENCY_COLOR: Record<'CNY' | 'USD', string> = {
  CNY: '#5EE6E6',
  USD: '#9B6BFF',
}
const CURRENCY_SYMBOL: Record<'CNY' | 'USD', string> = { CNY: '¥', USD: '$' }

type Currency = 'CNY' | 'USD'
interface SeriesPoint { t: number; v: number }
interface Series { currency: Currency; color: string; data: SeriesPoint[] }

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function fmtTick(t: number, spanMs: number): string {
  const d = new Date(t)
  if (spanMs <= RANGE_MS['24h']) return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function fmtFull(t: number): string {
  const d = new Date(t)
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** 生成"好看"的等距刻度 (1/2/5 × 10^n 步长) */
function niceScale(min: number, max: number, count = 4): { min: number; max: number; ticks: number[] } {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1, ticks: [0, 1] }
  if (min === max) {
    const delta = max === 0 ? 1 : Math.abs(max) * 0.1
    min -= delta
    max += delta
  }
  const rawStep = (max - min) / count
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)))
  const err = rawStep / mag
  const mult = err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1
  const step = mag * mult
  const lo = Math.floor(min / step) * step
  const hi = Math.ceil(max / step) * step
  const ticks: number[] = []
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Number(v.toFixed(6)))
  return { min: lo, max: hi, ticks }
}

function fmtMoney(v: number, currency: Currency): string {
  return `${CURRENCY_SYMBOL[currency]}${v.toFixed(2)}`
}

export default function BalanceTrendChart() {
  const points = useHistoryStore(s => s.points)
  const clearHistory = useHistoryStore(s => s.clearHistory)
  const [range, setRange] = useState<RangeKey>('all')
  const [width, setWidth] = useState(640)
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(entries => {
      const cw = entries[0]?.contentRect.width
      if (cw && cw > 0) setWidth(cw)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const filtered = useMemo(() => {
    if (range === 'all') return points
    const from = Date.now() - RANGE_MS[range]
    return points.filter(p => p.t >= from)
  }, [points, range])

  /** 每种货币一条序列 */
  const series = useMemo<Series[]>(() => {
    const byCur = new Map<Currency, SeriesPoint[]>()
    for (const p of filtered) {
      for (const b of p.balances) {
        const arr = byCur.get(b.currency) ?? []
        arr.push({ t: p.t, v: b.total })
        byCur.set(b.currency, arr)
      }
    }
    return [...byCur.entries()]
      .sort((a, b) => (a[0] === 'CNY' ? -1 : b[0] === 'CNY' ? 1 : a[0] < b[0] ? -1 : 1))
      .map(([currency, data]) => ({ currency, color: CURRENCY_COLOR[currency], data }))
  }, [filtered])

  /** hover 用: 每个快照一行, 带各货币取值 */
  const timeline = useMemo(
    () =>
      filtered.map(p => ({
        t: p.t,
        isAvailable: p.isAvailable,
        values: new Map<Currency, number>(p.balances.map(b => [b.currency, b.total])),
      })),
    [filtered],
  )

  const primary = series[0]
  const stats = useMemo(() => {
    if (!primary || primary.data.length === 0) return null
    const vals = primary.data.map(d => d.v)
    const first = vals[0]
    const last = vals[vals.length - 1]
    return {
      currency: primary.currency,
      last,
      delta: last - first,
      deltaPct: first !== 0 ? ((last - first) / first) * 100 : undefined,
      max: Math.max(...vals),
      min: Math.min(...vals),
      lastT: primary.data[primary.data.length - 1].t,
    }
  }, [primary])

  if (points.length === 0) {
    return (
      <section className="reveal-4 animate-fade-in-up mt-4">
        <div className="glass-panel flex flex-col items-center gap-3 px-6 py-10 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-cyan/20 to-violet/20 text-cyan ring-1 ring-cyan/30">
            <LineChart size={18} />
          </div>
          <div>
            <p className="font-display text-sm font-semibold text-text-primary">余额趋势</p>
            <p className="mt-1 text-xs text-text-muted">
              每次成功查询 DeepSeek 余额后会自动记录一个快照(仅存本浏览器),
              累积后这里会出现余额变化曲线。
            </p>
          </div>
        </div>
      </section>
    )
  }

  const innerW = Math.max(80, width - PAD.left - PAD.right)
  const innerH = CHART_H - PAD.top - PAD.bottom

  const tMin = timeline[0]?.t ?? 0
  const tMax = timeline[timeline.length - 1]?.t ?? 1
  const span = Math.max(1, tMax - tMin)
  const xScale = (t: number) => PAD.left + ((t - tMin) / span) * innerW

  const allVals = series.flatMap(s => s.data.map(d => d.v))
  const y = niceScale(Math.min(...allVals), Math.max(...allVals))
  const yScale = (v: number) =>
    PAD.top + (1 - (v - y.min) / Math.max(1e-9, y.max - y.min)) * innerH

  const linePath = (data: SeriesPoint[]) =>
    data.map((d, i) => `${i === 0 ? 'M' : 'L'}${xScale(d.t).toFixed(1)},${yScale(d.v).toFixed(1)}`).join(' ')
  const areaPath = (data: SeriesPoint[]) =>
    `${linePath(data)} L${xScale(data[data.length - 1].t).toFixed(1)},${(PAD.top + innerH).toFixed(1)} L${xScale(data[0].t).toFixed(1)},${(PAD.top + innerH).toFixed(1)} Z`

  const xTickCount = 4
  const xTicks = Array.from({ length: xTickCount }, (_, i) => tMin + (span * i) / (xTickCount - 1))
  const lastPoint = primary?.data[primary.data.length - 1]

  const hover = hoverIdx !== null ? timeline[hoverIdx] : null
  const hoverPrev = hoverIdx !== null && hoverIdx > 0 ? timeline[hoverIdx - 1] : null

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (timeline.length === 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    const t = tMin + ((e.clientX - rect.left - PAD.left) / innerW) * span
    let best = 0
    let bestDist = Infinity
    for (let i = 0; i < timeline.length; i++) {
      const d = Math.abs(timeline[i].t - t)
      if (d < bestDist) {
        bestDist = d
        best = i
      }
    }
    setHoverIdx(best)
  }

  const tipW = 190
  const tipLeft =
    hover !== null
      ? Math.max(8, Math.min(xScale(hover.t) + 14, width - tipW - 8))
      : 0
  const tipTop = hover !== null ? Math.max(8, PAD.top + 6) : 0

  return (
    <section className="reveal-4 animate-fade-in-up mt-4">
      <div className="glass-panel p-5">
        {/* 头部: 标题 + 范围筛选 + 清空 */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-cyan/20 to-violet/20 text-cyan ring-1 ring-cyan/30">
              <LineChart size={14} />
            </div>
            <h3 className="font-display text-base font-semibold text-text-primary">余额趋势</h3>
            <span className="pill">{filtered.length} 条记录</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-ink-500/60 bg-ink-800/60 p-0.5">
              {RANGE_ORDER.map(k => (
                <button
                  key={k}
                  onClick={() => {
                    setRange(k)
                    setHoverIdx(null)
                  }}
                  className={cn(
                    'rounded-md px-2.5 py-1 font-mono text-[11px] transition-colors',
                    range === k
                      ? 'bg-cyan/15 text-cyan'
                      : 'text-text-muted hover:text-text-secondary',
                  )}
                >
                  {RANGE_LABEL[k]}
                </button>
              ))}
            </div>
            <button
              onClick={() => {
                if (window.confirm('确定清空所有 DeepSeek 余额记录吗?此操作不可恢复。')) {
                  clearHistory()
                  setHoverIdx(null)
                }
              }}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-ink-500 text-text-muted transition-all hover:border-rose/50 hover:text-rose"
              aria-label="清空余额记录"
              title="清空余额记录"
            >
              <Trash2 size={13} />
            </button>
          </div>
        </header>

        {/* 统计摘要 */}
        {stats && (
          <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
            <StatCard
              label="当前余额"
              value={fmtMoney(stats.last, stats.currency)}
              sub={fmtFull(stats.lastT)}
            />
            <StatCard
              label="期间变化"
              value={`${stats.delta >= 0 ? '+' : ''}${stats.delta.toFixed(2)}`}
              sub={
                stats.deltaPct !== undefined
                  ? `${stats.deltaPct >= 0 ? '+' : ''}${stats.deltaPct.toFixed(1)}%`
                  : undefined
              }
              tone={stats.delta > 0 ? 'up' : stats.delta < 0 ? 'down' : 'flat'}
            />
            <StatCard label="期间最高" value={fmtMoney(stats.max, stats.currency)} />
            <StatCard label="期间最低" value={fmtMoney(stats.min, stats.currency)} />
          </div>
        )}

        {/* 图表区 */}
        <div ref={wrapRef} className="relative mt-3">
          {series.length === 0 ? (
            <div className="flex h-[220px] items-center justify-center text-xs text-text-muted">
              该时间范围内暂无记录
            </div>
          ) : filtered.length === 1 ? (
            <div className="flex h-[220px] flex-col items-center justify-center gap-2 text-xs text-text-muted">
              <Activity size={16} className="text-cyan" />
              <span>
                已记录 1 次({fmtMoney((timeline[0].values.get(primary?.currency ?? 'CNY')) ?? 0, primary?.currency ?? 'CNY')}),
                继续查询即可看到曲线变化
              </span>
            </div>
          ) : (
            <>
              <svg
                width={width}
                height={CHART_H}
                viewBox={`0 0 ${width} ${CHART_H}`}
                className="block touch-none"
                onMouseMove={onMove}
                onMouseLeave={() => setHoverIdx(null)}
              >
                <defs>
                  <linearGradient id="btl-line" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#5EE6E6" />
                    <stop offset="100%" stopColor="#9B6BFF" />
                  </linearGradient>
                  <linearGradient id="btl-area" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="rgba(94,230,230,0.22)" />
                    <stop offset="100%" stopColor="rgba(94,230,230,0)" />
                  </linearGradient>
                </defs>

                {/* Y 网格 + 刻度 */}
                {y.ticks.map(v => (
                  <g key={v}>
                    <line
                      x1={PAD.left}
                      x2={width - PAD.right}
                      y1={yScale(v)}
                      y2={yScale(v)}
                      stroke="rgba(255,255,255,0.05)"
                    />
                    <text
                      x={PAD.left - 8}
                      y={yScale(v) + 3.5}
                      textAnchor="end"
                      className="fill-[#5E6378] font-mono text-[10px]"
                    >
                      {fmtMoney(v, primary?.currency ?? 'CNY')}
                    </text>
                  </g>
                ))}

                {/* X 刻度 */}
                {xTicks.map((t, i) => (
                  <text
                    key={t}
                    x={xScale(t)}
                    y={CHART_H - 8}
                    textAnchor={i === 0 ? 'start' : i === xTickCount - 1 ? 'end' : 'middle'}
                    className="fill-[#5E6378] font-mono text-[10px]"
                  >
                    {fmtTick(t, span)}
                  </text>
                ))}

                {/* 面积 + 折线 (主货币) */}
                {primary && primary.data.length > 1 && (
                  <>
                    <path d={areaPath(primary.data)} fill="url(#btl-area)" />
                    <path
                      d={linePath(primary.data)}
                      fill="none"
                      stroke="url(#btl-line)"
                      strokeWidth={2}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  </>
                )}
                {/* 其他货币细线 */}
                {series.slice(1).map(s =>
                  s.data.length > 1 ? (
                    <path
                      key={s.currency}
                      d={linePath(s.data)}
                      fill="none"
                      stroke={s.color}
                      strokeWidth={1.5}
                      strokeDasharray="4 3"
                      opacity={0.7}
                    />
                  ) : null,
                )}

                {/* 最新点 (脉冲) */}
                {lastPoint && (
                  <g>
                    <circle
                      cx={xScale(lastPoint.t)}
                      cy={yScale(lastPoint.v)}
                      r={7}
                      fill="rgba(94,230,230,0.22)"
                      className="animate-pulse-soft"
                    />
                    <circle
                      cx={xScale(lastPoint.t)}
                      cy={yScale(lastPoint.v)}
                      r={3.5}
                      fill="#5EE6E6"
                    />
                  </g>
                )}

                {/* hover 参考线 + 高亮点 */}
                {hover && (
                  <g>
                    <line
                      x1={xScale(hover.t)}
                      x2={xScale(hover.t)}
                      y1={PAD.top}
                      y2={PAD.top + innerH}
                      stroke="rgba(155,107,255,0.45)"
                      strokeDasharray="3 3"
                    />
                    {series.map(s => {
                      const pt = s.data.find(d => d.t === hover.t)
                      return pt ? (
                        <circle
                          key={s.currency}
                          cx={xScale(pt.t)}
                          cy={yScale(pt.v)}
                          r={3.5}
                          fill={s.color}
                          stroke="#0A0B14"
                          strokeWidth={1.5}
                        />
                      ) : null
                    })}
                  </g>
                )}
              </svg>

              {/* hover 明细浮层 */}
              {hover && (
                <div
                  className="pointer-events-none absolute z-10 rounded-lg border border-cyan/30 bg-ink-950/95 px-3 py-2 text-[11px] shadow-glow backdrop-blur-md"
                  style={{ left: tipLeft, top: tipTop, width: tipW }}
                >
                  <div className="font-mono text-text-muted">{fmtFull(hover.t)}</div>
                  {series.map(s => {
                    const v = hover.values.get(s.currency)
                    if (v === undefined) return null
                    const prev = hoverPrev?.values.get(s.currency)
                    const d = prev !== undefined ? v - prev : undefined
                    return (
                      <div key={s.currency} className="mt-1 flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-text-secondary">
                          <span
                            className="inline-block h-2 w-2 rounded-full"
                            style={{ background: s.color }}
                          />
                          {s.currency}
                        </span>
                        <span className="font-mono tabular-nums text-text-primary">
                          {fmtMoney(v, s.currency)}
                          {d !== undefined && d !== 0 && (
                            <span className={cn('ml-1.5', d < 0 ? 'text-rose' : 'text-cyan')}>
                              {d > 0 ? '+' : ''}
                              {d.toFixed(2)}
                            </span>
                          )}
                        </span>
                      </div>
                    )
                  })}
                  {!hover.isAvailable && (
                    <div className="mt-1 border-t border-ink-700/60 pt-1 text-amber">账户余额不可用</div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <footer className="mt-2 flex items-center justify-between text-[10px] text-text-muted">
          <span>
            最早记录 {fmtFull(points[0].t)} · 余额不变时约 30 分钟才补一个点
          </span>
          <span>数据仅保存在本浏览器 localStorage · 最多 5000 条</span>
        </footer>
      </div>
    </section>
  )
}

function StatCard({
  label,
  value,
  sub,
  tone,
}: {
  label: string
  value: string
  sub?: string
  tone?: 'up' | 'down' | 'flat'
}) {
  return (
    <div className="rounded-xl border border-ink-500/40 bg-ink-900/30 px-3 py-2">
      <p className="stat-label">{label}</p>
      <p
        className={cn(
          'mt-0.5 font-mono text-base font-semibold tabular-nums',
          tone === 'up' ? 'text-cyan' : tone === 'down' ? 'text-rose' : 'text-text-primary',
        )}
      >
        {value}
      </p>
      {sub && <p className="font-mono text-[10px] text-text-muted">{sub}</p>}
    </div>
  )
}
