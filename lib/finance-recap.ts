import type { FinancialTableData } from '@/lib/api'

/**
 * Agregasi baris card Financial (satu baris = satu tagihan) menjadi rekap per tenant
 * dan per aset. Dipakai tabel Financial dashboard, box outstanding per aset (BUG-107)
 * dan download Excel (BUG-106) supaya angkanya selalu sama.
 */

export type FinancialPaymentStatus =
  | 'overdue'
  | 'reminder_needed'
  | 'paid_partial'
  | 'scheduled'
  | 'paid'

export const PAYMENT_STATUS_ORDER: Record<FinancialPaymentStatus, number> = {
  overdue: 0,
  reminder_needed: 1,
  paid_partial: 2,
  scheduled: 3,
  paid: 4,
}

export const PAYMENT_STATUS_LABEL: Record<FinancialPaymentStatus, string> = {
  overdue: 'Overdue',
  reminder_needed: 'Reminder Needed',
  paid_partial: 'Paid Partial',
  scheduled: 'Scheduled',
  paid: 'Paid',
}

function isPastDue(row: FinancialTableData): boolean {
  if (!row.dueDateIso) return false
  const t = new Date(row.dueDateIso)
  if (Number.isNaN(t.getTime())) return false
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime() < today.getTime()
}

export function normalizePaymentStatus(row: FinancialTableData): FinancialPaymentStatus {
  const raw = String(row.status || '').toLowerCase().trim()
  if (raw in PAYMENT_STATUS_ORDER) return raw as FinancialPaymentStatus
  if (raw === 'on process') return 'scheduled'
  return isPastDue(row) ? 'overdue' : 'scheduled'
}

export function worstStatus(rows: FinancialTableData[]): FinancialPaymentStatus {
  let worst: FinancialPaymentStatus = 'paid'
  for (const row of rows) {
    const st = normalizePaymentStatus(row)
    if (PAYMENT_STATUS_ORDER[st] < PAYMENT_STATUS_ORDER[worst]) worst = st
  }
  return worst
}

export interface FinanceTotals {
  /**
   * Tunggakan: nilai tagihan ber-nomor invoice yang sudah lewat jatuh tempo dan
   * belum lunas, BELUM dipotong pembayaran (tunggakan - paid = sisa yang telat).
   */
  arrears: number
  /** Nilai invoice yang sudah dibayar */
  paid: number
  /** Outstanding piutang: sisa invoice ber-nomor yang belum lunas */
  receivable: number
  maxAging: number
}

/**
 * "Sudah dibayar" hanya menghitung pembayaran atas tagihan yang masih berjalan
 * (belum lunas), bukan akumulasi semua pembayaran yang sudah tuntas.
 */
export function sumTotals(rows: FinancialTableData[]): FinanceTotals {
  return rows.reduce<FinanceTotals>(
    (t, r) => ({
      arrears: t.arrears + (r.outstandingAmount ?? 0),
      paid: t.paid + (isSettled(r) ? 0 : (r.paidAmount ?? 0)),
      receivable: t.receivable + (r.receivableAmount ?? 0),
      maxAging: Math.max(t.maxAging, r.aging || 0),
    }),
    { arrears: 0, paid: 0, receivable: 0, maxAging: 0 }
  )
}

/** Tagihan sudah tuntas: lunas penuh, tidak menyisakan piutang. */
export function isSettled(row: FinancialTableData): boolean {
  if (row.fullyPaid !== undefined) return row.fullyPaid
  return normalizePaymentStatus(row) === 'paid'
}

export interface TenantFinancialGroup extends FinanceTotals {
  key: string
  tenantId: string | undefined
  nama: string
  aset: string
  unit: string
  logs: FinancialTableData[]
  status: FinancialPaymentStatus
  /** Nilai kontrak keseluruhan (tenant.rent_price) */
  contractValue: number
}

function earliestDueMs(logs: FinancialTableData[]): number {
  let min = Infinity
  for (const r of logs) {
    if (!r.dueDateIso) continue
    const t = new Date(r.dueDateIso).getTime()
    if (!Number.isNaN(t)) min = Math.min(min, t)
  }
  return min === Infinity ? 0 : min
}

export function groupByTenant(
  rows: FinancialTableData[],
  contractByTenantId: Map<string, number>
): TenantFinancialGroup[] {
  const map = new Map<string, FinancialTableData[]>()
  for (const row of rows) {
    const key = row.tenantId || `${row.nama}::${row.aset}::${row.unit}`
    const list = map.get(key)
    if (list) list.push(row)
    else map.set(key, [row])
  }

  const groups: TenantFinancialGroup[] = []
  for (const [key, logs] of map) {
    const first = logs[0]
    groups.push({
      key,
      tenantId: first.tenantId,
      nama: first.nama,
      aset: first.aset,
      unit: first.unit,
      logs,
      status: worstStatus(logs),
      contractValue: first.tenantId ? (contractByTenantId.get(first.tenantId) ?? 0) : 0,
      ...sumTotals(logs),
    })
  }

  groups.sort((a, b) => {
    const sa = PAYMENT_STATUS_ORDER[a.status]
    const sb = PAYMENT_STATUS_ORDER[b.status]
    if (sa !== sb) return sa - sb
    const da = earliestDueMs(a.logs)
    const db = earliestDueMs(b.logs)
    if (!da && !db) return a.nama.localeCompare(b.nama, 'id')
    if (!da) return 1
    if (!db) return -1
    return da - db
  })
  return groups
}

export interface AssetFinancialSummary extends FinanceTotals {
  aset: string
  tenantCount: number
  contractValue: number
}

/** BUG-107: rekap per aset, diurutkan dari outstanding piutang terbesar. */
export function summarizeByAsset(groups: TenantFinancialGroup[]): AssetFinancialSummary[] {
  const map = new Map<string, AssetFinancialSummary>()
  for (const g of groups) {
    const cur = map.get(g.aset) ?? {
      aset: g.aset,
      tenantCount: 0,
      contractValue: 0,
      arrears: 0,
      paid: 0,
      receivable: 0,
      maxAging: 0,
    }
    cur.tenantCount += 1
    cur.contractValue += g.contractValue
    cur.arrears += g.arrears
    cur.paid += g.paid
    cur.receivable += g.receivable
    cur.maxAging = Math.max(cur.maxAging, g.maxAging)
    map.set(g.aset, cur)
  }
  return [...map.values()].sort(
    (a, b) => b.receivable - a.receivable || a.aset.localeCompare(b.aset, 'id')
  )
}

export function formatRupiah(value: number): string {
  const n = Number.isFinite(value) ? Math.round(value) : 0
  return `Rp ${n.toLocaleString('id-ID')}`
}
