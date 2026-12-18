import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { DeepseekBalanceInfo } from '@/types/plan'

/**
 * DeepSeek 余额历史记录。
 *
 * DeepSeek 官方没有开放调用明细 API, 无法回查历史余额;
 * 所以在每次余额查询成功后, 把快照追加到本 store,
 * 通过 zustand persist 持久化在浏览器 localStorage,
 * 前端即可绘制"余额随时间变化"的趋势曲线。
 *
 * 数据只存在用户本地浏览器, 不上传任何服务器。
 */

export interface BalanceSnapshot {
  /** 快照时间 (epoch ms) */
  t: number
  /** 账户是否可用 (is_available) */
  isAvailable: boolean
  balances: {
    currency: 'CNY' | 'USD'
    total: number
    granted: number
    toppedUp: number
  }[]
}

interface HistoryState {
  points: BalanceSnapshot[]
  /** 记录一次余额快照 (数值未变且间隔很短时自动跳过, 避免刷屏) */
  recordBalance: (infos: DeepseekBalanceInfo[], isAvailable: boolean) => void
  clearHistory: () => void
}

/** 最多保留的快照条数 (防止 localStorage 无限膨胀; 5000 条 ≈ 650KB, 约 3 个月密采样) */
const MAX_POINTS = 5000
/** 数值没变化时, 超过这个间隔才补一个新点, 保证曲线时间轴不缩成一点 */
const DEDUPE_WINDOW_MS = 30 * 60_000

function sameBalances(
  a: BalanceSnapshot['balances'],
  b: BalanceSnapshot['balances'],
): boolean {
  if (a.length !== b.length) return false
  return a.every((item, i) =>
    item.currency === b[i].currency &&
    item.total === b[i].total &&
    item.granted === b[i].granted &&
    item.toppedUp === b[i].toppedUp,
  )
}

export const useHistoryStore = create<HistoryState>()(
  persist(
    (set, get) => ({
      points: [],
      recordBalance: (infos, isAvailable) => {
        const balances = infos
          .map(i => ({
            currency: i.currency,
            total: Number(i.total_balance),
            granted: Number(i.granted_balance),
            toppedUp: Number(i.topped_up_balance),
          }))
          .filter(b => Number.isFinite(b.total))
        if (balances.length === 0) return

        const now = Date.now()
        const { points } = get()
        const last = points[points.length - 1]
        if (
          last &&
          last.isAvailable === isAvailable &&
          sameBalances(last.balances, balances) &&
          now - last.t < DEDUPE_WINDOW_MS
        ) {
          return
        }
        set({ points: [...points, { t: now, isAvailable, balances }].slice(-MAX_POINTS) })
      },
      clearHistory: () => set({ points: [] }),
    }),
    { name: 'deepseek-balance-history' },
  ),
)
