'use client'

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowUpDown, ChevronRight, Download, Loader2 } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Button } from '@/components/ui/button'
import { dashboardApi, tenantsApi, type FinancialTableData, type Tenant } from '@/lib/api'
import LoadingSkeleton from '@/components/loading-skeleton'
import { useCurrentUrl, withReturnTo } from '@/lib/return-to'
import { getAuthRoleName } from '@/lib/auth-utils'
import toast from 'react-hot-toast'
import {
  PAYMENT_STATUS_ORDER,
  formatRupiah,
  groupByTenant,
  normalizePaymentStatus,
  summarizeByAsset,
  sumTotals,
  type FinancialPaymentStatus,
} from '@/lib/finance-recap'
import { downloadFinanceRecapExcel } from '@/lib/finance-export'

const TABLE_PAGE_SIZE = 10

interface FinancialTableProps {
  selectedAssetId?: string
}

/** Backend createResponse: { data, message, status }; ApiClient sering mengembalikan objek ini sebagai response.data */
function normalizeDashboardList<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) return payload as T[]
  if (payload && typeof payload === 'object' && 'data' in payload) {
    const inner = (payload as { data: unknown }).data
    if (Array.isArray(inner)) return inner as T[]
  }
  return []
}

/** Arah urutan detail penagihan: jatuh tempo terbaru dulu, atau terlama dulu. */
type DueDateSort = 'newest' | 'oldest'

function dueDateTime(row: FinancialTableData): number | null {
  if (!row.dueDateIso) return null
  const t = new Date(row.dueDateIso).getTime()
  return Number.isNaN(t) ? null : t
}

/**
 * Urutkan detail penagihan berdasarkan jatuh tempo. Tagihan tanpa tanggal jatuh
 * tempo selalu di bawah, baik saat terbaru dulu maupun terlama dulu. Jatuh tempo
 * sama dipisah oleh status (overdue dulu) supaya urutannya stabil.
 */
function compareByDueDate(
  a: FinancialTableData,
  b: FinancialTableData,
  direction: DueDateSort
): number {
  const ta = dueDateTime(a)
  const tb = dueDateTime(b)
  if (ta === null || tb === null) {
    if (ta === tb) return 0
    return ta === null ? 1 : -1
  }
  if (ta !== tb) return direction === 'newest' ? tb - ta : ta - tb

  const sa = PAYMENT_STATUS_ORDER[normalizePaymentStatus(a)]
  const sb = PAYMENT_STATUS_ORDER[normalizePaymentStatus(b)]
  return sa - sb
}

function PaymentStatusBadge({ status }: { status: FinancialPaymentStatus }) {
  if (status === 'overdue') {
    return (
      <span className="inline-flex max-w-full rounded-full border border-red-100 bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 sm:px-2.5 sm:text-sm">
        Overdue
      </span>
    )
  }
  if (status === 'reminder_needed') {
    return (
      <span className="inline-flex max-w-full rounded-full border border-amber-100 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 sm:px-2.5 sm:text-sm">
        Reminder Needed
      </span>
    )
  }
  if (status === 'paid_partial') {
    return (
      <span className="inline-flex max-w-full rounded-full border border-sky-100 bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800 sm:px-2.5 sm:text-sm">
        Paid Partial
      </span>
    )
  }
  if (status === 'paid') {
    return (
      <span className="inline-flex max-w-full rounded-full border border-emerald-100 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800 sm:px-2.5 sm:text-sm">
        Paid
      </span>
    )
  }
  return (
    <span className="inline-flex max-w-full rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700 sm:px-2.5 sm:text-sm">
      Scheduled
    </span>
  )
}

/** Keterangan status di sisi bawah card, disamakan polanya dengan card Legal. */
const PAYMENT_STATUS_LEGEND: { label: string; description: string; dotClassName: string }[] = [
  { label: 'Paid', description: 'sudah dibayar lunas', dotClassName: 'bg-emerald-500' },
  { label: 'Paid Partial', description: 'baru dibayar sebagian', dotClassName: 'bg-sky-500' },
  { label: 'Scheduled', description: 'belum jatuh tempo', dotClassName: 'bg-slate-400' },
  {
    label: 'Reminder Needed',
    description: 'H-7 jatuh tempo / no. invoice belum diisi',
    dotClassName: 'bg-amber-400',
  },
  { label: 'Overdue', description: 'telah jatuh tempo (sudah ada no. invoice)', dotClassName: 'bg-red-500' },
]

function PaymentStatusLegend() {
  return (
    <div className="mt-4 flex flex-col gap-2 text-sm text-slate-600 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-6 sm:gap-y-2">
      {PAYMENT_STATUS_LEGEND.map((item) => (
        <span className="flex items-center gap-2" key={item.label}>
          <span className={`h-2 w-2 shrink-0 rounded-full ${item.dotClassName}`} aria-hidden />
          <span className="font-medium uppercase tracking-wide text-slate-500">
            {item.label} — {item.description}
          </span>
        </span>
      ))}
    </div>
  )
}

const formatInvoiceRupiah = formatRupiah

/** Nilai kontrak termasuk PPN; data lama tanpa total_price dihitung dari rent_price + ppn. */
function contractValueOf(tenant: Pick<Tenant, 'rent_price' | 'ppn' | 'total_price'>): number {
  const total = Number(tenant.total_price) || 0
  if (total > 0) return total
  return (Number(tenant.rent_price) || 0) + (Number(tenant.ppn) || 0)
}

/** BUG-107: box rekap outstanding piutang per aset (+ total semua aset). */
function AssetOutstandingBoxes({
  summaries,
  totals,
}: {
  summaries: ReturnType<typeof summarizeByAsset>
  totals: ReturnType<typeof sumTotals>
}) {
  if (summaries.length === 0) return null
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Outstanding per aset</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-4">
          <p className="text-sm font-semibold text-blue-900">
            {summaries.length > 1 ? 'Total semua aset' : 'Total aset'}
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-blue-950">{formatRupiah(totals.receivable)}</p>
        </div>
        {summaries.map((a) => (
          <div key={a.aset} className="rounded-lg border border-slate-200 bg-white p-4">
            <p className="truncate text-sm font-semibold text-slate-800" title={a.aset}>
              {a.aset}
            </p>
            <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">{formatRupiah(a.receivable)}</p>
            <p className="mt-1 text-xs text-slate-500">{`${a.tenantCount} tenant`}</p>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function FinancialTable({ selectedAssetId = 'all' }: FinancialTableProps) {
  const currentUrl = useCurrentUrl()
  const [rows, setRows] = useState<FinancialTableData[]>([])
  const [tenantRentById, setTenantRentById] = useState<Map<string, number>>(new Map())
  const [loading, setLoading] = useState(true)
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set())
  const [visibleCount, setVisibleCount] = useState(TABLE_PAGE_SIZE)
  /** Detail penagihan diurutkan dari jatuh tempo terbaru; bisa dibalik ke terlama. */
  const [dueDateSort, setDueDateSort] = useState<DueDateSort>('newest')
  const scrollRef = useRef<HTMLDivElement>(null)
  const scrollTsRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        setLoading(true)
        const assetParam = selectedAssetId !== 'all' ? selectedAssetId : undefined
        const [financialRes, tenantRes] = await Promise.all([
          dashboardApi.getFinancialTable(assetParam),
          tenantsApi.getTenants({
            limit: 10000,
            offset: 0,
            ...(assetParam ? { asset_id: assetParam } : {}),
          }),
        ])
        if (cancelled) return

        if (financialRes.success && financialRes.data != null) {
          setRows(normalizeDashboardList<FinancialTableData>(financialRes.data))
        } else {
          setRows([])
        }

        if (tenantRes.success && tenantRes.data != null) {
          const tenants = normalizeDashboardList<Tenant>(tenantRes.data)
          const rentMap = new Map<string, number>()
          for (const tenant of tenants) {
            if (tenant.id) {
              // Nilai kontrak termasuk PPN (total_price = rent_price + ppn)
              rentMap.set(tenant.id, contractValueOf(tenant))
            }
          }
          setTenantRentById(rentMap)
        } else {
          setTenantRentById(new Map())
        }
      } catch (err) {
        console.error('Error loading financial table:', err)
        if (!cancelled) {
          setRows([])
          setTenantRentById(new Map())
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [selectedAssetId])

  useEffect(() => {
    setVisibleCount(TABLE_PAGE_SIZE)
  }, [selectedAssetId, rows])

  /** Tampilkan semua baris dari API (termasuk sudah dibayar / selesai). */
  const displayRows = useMemo(() => rows, [rows])

  const tenantGroups = useMemo(
    () => groupByTenant(displayRows, tenantRentById),
    [displayRows, tenantRentById]
  )

  /** BUG-107: rekap outstanding per aset */
  const assetSummaries = useMemo(() => summarizeByAsset(tenantGroups), [tenantGroups])
  const grandTotals = useMemo(() => sumTotals(displayRows), [displayRows])

  const [canDownload, setCanDownload] = useState(false)
  useEffect(() => {
    const role = (getAuthRoleName() || '').toLowerCase()
    setCanDownload(role === 'admin' || role === 'super_admin')
  }, [])
  const [downloading, setDownloading] = useState(false)
  const handleDownload = async () => {
    try {
      setDownloading(true)
      const label =
        selectedAssetId !== 'all'
          ? (displayRows[0]?.aset || 'aset').toLowerCase().replace(/[^a-z0-9]+/g, '-')
          : 'semua-aset'
      await downloadFinanceRecapExcel(displayRows, tenantRentById, label)
    } catch (err) {
      console.error('Error downloading finance recap:', err)
      toast.error('Gagal membuat file Excel')
    } finally {
      setDownloading(false)
    }
  }

  const visibleTenantGroups = useMemo(
    () => tenantGroups.slice(0, visibleCount),
    [tenantGroups, visibleCount]
  )

  const handleScroll = useCallback(() => {
    const now = Date.now()
    if (now - scrollTsRef.current < 200) return
    const el = scrollRef.current
    if (!el) return
    if (el.scrollHeight - el.scrollTop - el.clientHeight >= 80) return
    scrollTsRef.current = now
    setVisibleCount((c) =>
      c >= tenantGroups.length ? c : Math.min(c + TABLE_PAGE_SIZE, tenantGroups.length)
    )
  }, [tenantGroups.length])

  const toggleExpanded = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  /** Kolom tabel utama = ringkasan per tenant */
  const parentColCount = 10

  if (loading) {
    return <LoadingSkeleton height="h-64" text="Memuat data financial..." />
  }

  return (
    <Card className="border border-gray-200 shadow-sm">
      <CardHeader className="flex flex-col gap-3 pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <CardTitle className="text-xl font-bold tracking-tight text-slate-900">Financial</CardTitle>
          <CardDescription className="text-base text-slate-500">
            Ringkasan invoice per tenant, termasuk yang sudah dibayar maupun belum dibayar.
          </CardDescription>
        </div>
        {canDownload && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0 gap-2"
            disabled={downloading || displayRows.length === 0}
            onClick={handleDownload}
          >
            {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Download Excel
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-6">
        <AssetOutstandingBoxes summaries={assetSummaries} totals={grandTotals} />
        <div
          ref={scrollRef}
          className="h-[380px] overflow-auto overscroll-contain rounded-lg border border-slate-100 [&_[data-slot=table-container]]:overflow-visible"
          onScroll={handleScroll}
        >
          <Table className="w-full min-w-[880px] table-auto">
            <TableHeader className="sticky top-0 z-10 bg-white">
              <TableRow className="border-b border-slate-100 hover:bg-transparent">
                <TableHead className="w-10 shrink-0 px-2" />
                <TableHead className="w-11 shrink-0 whitespace-nowrap text-xs font-semibold uppercase tracking-wider text-slate-500">
                  No
                </TableHead>
                <TableHead className="min-w-[140px] max-w-[220px] whitespace-normal text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Nama
                </TableHead>
                <TableHead className="w-[9.5rem] min-w-[9.5rem] shrink-0 whitespace-nowrap text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Status
                </TableHead>
                <TableHead className="min-w-[10rem] whitespace-normal text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Aset / Unit
                </TableHead>
                <TableHead className="whitespace-normal text-right text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Nilai kontrak
                </TableHead>
                <TableHead
                  className="whitespace-normal text-right text-xs font-semibold uppercase tracking-wider text-slate-500"
                  title="Nilai tagihan ber-nomor invoice yang sudah lewat jatuh tempo dan belum lunas, sebelum dikurangi pembayaran"
                >
                  Nilai tunggakan
                </TableHead>
                <TableHead className="whitespace-normal text-right text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Sudah dibayar
                </TableHead>
                <TableHead
                  className="whitespace-normal text-right text-xs font-semibold uppercase tracking-wider text-slate-500"
                  title="Sisa semua invoice (sudah ada nomor invoice) yang belum lunas, sudah maupun belum jatuh tempo"
                >
                  Outstanding piutang
                </TableHead>
                <TableHead className="w-[132px] whitespace-nowrap text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Action
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tenantGroups.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={parentColCount} className="py-10 text-center text-base text-muted-foreground">
                    Tidak ada data invoice untuk ditampilkan.
                  </TableCell>
                </TableRow>
              ) : (
                visibleTenantGroups.map((group, groupIndex) => {
                  const isOpen = expandedKeys.has(group.key)
                  const sortedByDueDate = [...group.logs].sort((x, y) =>
                    compareByDueDate(x, y, dueDateSort)
                  )
                  const groupStatus = group.status

                  return (
                    <Fragment key={`fin-g-${group.key}`}>
                      <TableRow
                        className="border-b border-slate-100 bg-slate-50/80 last:border-0"
                      >
                        <TableCell className="w-10 shrink-0 px-2 align-middle">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 shrink-0 text-slate-600"
                            aria-expanded={isOpen}
                            aria-label={isOpen ? 'Tutup detail tagihan' : 'Buka detail tagihan'}
                            onClick={() => toggleExpanded(group.key)}
                          >
                            <ChevronRight
                              className={`h-4 w-4 transition-transform ${isOpen ? 'rotate-90' : ''}`}
                            />
                          </Button>
                        </TableCell>
                        <TableCell className="w-11 shrink-0 text-center text-base font-medium text-slate-700">
                          {groupIndex + 1}
                        </TableCell>
                        <TableCell className="min-w-0 max-w-[220px] break-words align-middle text-base font-bold whitespace-normal text-slate-900">
                          {group.nama}
                        </TableCell>
                        <TableCell className="w-[9.5rem] min-w-[9.5rem] shrink-0 align-middle">
                          <PaymentStatusBadge status={groupStatus} />
                        </TableCell>
                        <TableCell className="min-w-0 break-words align-middle border-l border-slate-200/80 pl-3 text-sm whitespace-normal text-slate-700">
                          <span className="block font-medium text-slate-800">{group.aset}</span>
                          <span className="block text-slate-500">{group.unit}</span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right text-sm font-bold tabular-nums text-slate-900">
                          {formatInvoiceRupiah(group.contractValue)}
                        </TableCell>
                        <TableCell
                          className={`whitespace-nowrap text-right text-sm font-bold tabular-nums ${
                            group.arrears > 0 ? 'text-red-600' : 'text-slate-900'
                          }`}
                        >
                          {formatInvoiceRupiah(group.arrears)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right text-sm font-bold tabular-nums text-emerald-700">
                          {formatInvoiceRupiah(group.paid)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right text-sm font-bold tabular-nums text-slate-900">
                          {formatInvoiceRupiah(group.receivable)}
                        </TableCell>
                        <TableCell className="min-w-0 align-middle">
                          {group.tenantId ? (
                            <Button
                              asChild
                              size="sm"
                              className="h-8 max-w-full truncate rounded-md bg-blue-600 px-2 text-sm font-semibold text-white hover:bg-blue-700"
                            >
                              <Link href={withReturnTo(`/tenants/edit/${group.tenantId}?tab=finance`, currentUrl)}>Update Data</Link>
                            </Button>
                          ) : (
                            <Button size="sm" disabled className="h-8 max-w-full truncate rounded-md px-2 text-sm font-semibold">
                              Update Data
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                      {isOpen && (
                        <TableRow className="border-b border-slate-100 hover:bg-transparent">
                          <TableCell colSpan={parentColCount} className="p-0 align-middle">
                            <div className="border-t border-emerald-200/70 bg-gradient-to-br from-emerald-50/95 via-teal-50/50 to-white py-3 pl-6 pr-3 sm:pl-8 sm:pr-4 dark:border-emerald-800/50 dark:from-emerald-950/35 dark:via-teal-950/20 dark:to-transparent">
                              <p className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-200">
                                <span className="h-3 w-1 shrink-0 rounded-full bg-emerald-500" aria-hidden />
                                Detail penagihan
                              </p>
                              <div className="rounded-lg border border-emerald-200/60 bg-white/95 shadow-sm ring-1 ring-emerald-100/80 dark:border-emerald-800/40 dark:bg-slate-950/40 dark:ring-emerald-900/30">
                                <Table className="w-full min-w-[880px]">
                                  <TableHeader>
                                    <TableRow className="border-b border-emerald-100/80 bg-emerald-50/70 hover:bg-emerald-50/70 dark:border-emerald-900/40 dark:bg-emerald-950/30">
                                      <TableHead className="w-10 whitespace-nowrap text-xs font-semibold uppercase tracking-wider text-emerald-900/70 dark:text-emerald-200/80">
                                        No
                                      </TableHead>
                                      <TableHead className="min-w-[7rem] whitespace-nowrap text-xs font-semibold uppercase tracking-wider text-emerald-900/70 dark:text-emerald-200/80">
                                        Nomor invoice
                                      </TableHead>
                                      <TableHead className="min-w-[8rem] whitespace-nowrap text-xs font-semibold uppercase tracking-wider text-emerald-900/70 dark:text-emerald-200/80">
                                        Periode tagihan
                                      </TableHead>
                                      <TableHead className="w-32 whitespace-nowrap text-xs font-semibold uppercase tracking-wider text-emerald-900/70 dark:text-emerald-200/80">
                                        Tanggal invoice
                                      </TableHead>
                                      <TableHead className="min-w-[6rem] whitespace-nowrap text-xs font-semibold uppercase tracking-wider text-emerald-900/70 dark:text-emerald-200/80">
                                        No. SPK
                                      </TableHead>
                                      <TableHead className="min-w-[8rem] whitespace-nowrap p-0 text-xs font-semibold uppercase tracking-wider text-emerald-900/70 dark:text-emerald-200/80">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setDueDateSort((prev) => (prev === 'newest' ? 'oldest' : 'newest'))
                                          }
                                          title={
                                            dueDateSort === 'newest'
                                              ? 'Urut jatuh tempo terbaru dulu — klik untuk terlama dulu'
                                              : 'Urut jatuh tempo terlama dulu — klik untuk terbaru dulu'
                                          }
                                          className="flex w-full items-center gap-1 px-2 py-2 text-left text-xs font-semibold uppercase tracking-wider text-emerald-900/70 transition-colors hover:text-emerald-900 dark:text-emerald-200/80 dark:hover:text-emerald-100"
                                        >
                                          Jatuh tempo
                                          <ArrowUpDown className="h-3 w-3 shrink-0" aria-hidden />
                                          <span className="text-[0.625rem] font-medium normal-case tracking-normal text-emerald-700/80 dark:text-emerald-300/80">
                                            {dueDateSort === 'newest' ? 'Terbaru' : 'Terlama'}
                                          </span>
                                        </button>
                                      </TableHead>
                                      <TableHead className="w-28 whitespace-nowrap text-xs font-semibold uppercase tracking-wider text-emerald-900/70 dark:text-emerald-200/80">
                                        Status tagihan
                                      </TableHead>
                                      <TableHead className="min-w-[10rem] max-w-[14rem] whitespace-normal text-xs font-semibold uppercase tracking-wider text-emerald-900/70 dark:text-emerald-200/80">
                                        Catatan
                                      </TableHead>
                                      <TableHead className="w-32 whitespace-nowrap text-right text-xs font-semibold uppercase tracking-wider text-emerald-900/70 dark:text-emerald-200/80">
                                        Nilai invoice
                                      </TableHead>
                                      <TableHead className="w-32 whitespace-nowrap text-right text-xs font-semibold uppercase tracking-wider text-emerald-900/70 dark:text-emerald-200/80">
                                        Dibayar
                                      </TableHead>
                                      <TableHead className="w-32 whitespace-nowrap text-right text-xs font-semibold uppercase tracking-wider text-emerald-900/70 dark:text-emerald-200/80">
                                        Sisa
                                      </TableHead>
                                      <TableHead className="w-24 whitespace-nowrap text-xs font-semibold uppercase tracking-wider text-emerald-900/70 dark:text-emerald-200/80">
                                        Aging
                                      </TableHead>
                                    </TableRow>
                                  </TableHeader>
                                  <TableBody>
                                    {sortedByDueDate.map((row, logIdx) => {
                                      const displayStatus = normalizePaymentStatus(row)
                                      const catatanTampil =
                                        row.catatan && row.catatan.trim() !== '' && row.catatan !== '-'
                                          ? row.catatan
                                          : '—'
                                      const periode =
                                        row.periodeTagihan && row.periodeTagihan !== '-' ? row.periodeTagihan : '—'
                                      const spk = row.nomorSpk && row.nomorSpk !== '-' ? row.nomorSpk : '—'
                                      const jt = row.jatuhTempo && row.jatuhTempo !== '-' ? row.jatuhTempo : '—'
                                      return (
                                        <TableRow
                                          key={`fin-${group.key}-${row.id}`}
                                          className="border-b border-emerald-50/80 last:border-0 hover:bg-emerald-50/30 dark:border-emerald-900/20 dark:hover:bg-emerald-950/20"
                                        >
                                          <TableCell className="text-center text-base text-slate-600">
                                            {logIdx + 1}
                                          </TableCell>
                                          <TableCell className="min-w-0 break-words align-middle text-base whitespace-normal text-slate-800">
                                            {row.nomorInvoice?.trim() ? row.nomorInvoice : '—'}
                                          </TableCell>
                                          <TableCell className="min-w-0 break-words align-middle text-base whitespace-normal text-slate-700">
                                            {periode}
                                          </TableCell>
                                          <TableCell className="min-w-0 break-words align-middle text-base whitespace-normal text-slate-700">
                                            {row.tanggalInvoice && row.tanggalInvoice !== '-' ? row.tanggalInvoice : '—'}
                                          </TableCell>
                                          <TableCell className="whitespace-nowrap align-middle font-mono text-sm text-slate-800">
                                            {spk}
                                          </TableCell>
                                          <TableCell className="min-w-0 whitespace-nowrap align-middle text-sm text-slate-700">
                                            {jt}
                                          </TableCell>
                                          <TableCell className="align-middle">
                                            <PaymentStatusBadge status={displayStatus} />
                                          </TableCell>
                                          <TableCell className="min-w-0 break-words align-middle text-base whitespace-normal text-slate-600">
                                            {catatanTampil}
                                          </TableCell>
                                          <TableCell className="whitespace-nowrap text-right text-sm font-bold tabular-nums text-slate-900">
                                            {formatInvoiceRupiah(row.nilaiInvoice)}
                                          </TableCell>
                                          <TableCell className="whitespace-nowrap text-right text-base tabular-nums text-emerald-700">
                                            {row.paidAmount ? formatInvoiceRupiah(row.paidAmount) : '—'}
                                          </TableCell>
                                          <TableCell className="whitespace-nowrap text-right text-base tabular-nums text-slate-900">
                                            {row.receivableAmount ? formatInvoiceRupiah(row.receivableAmount) : '—'}
                                          </TableCell>
                                          <TableCell className="text-base font-bold tabular-nums">
                                            {row.aging > 0 ? (
                                              <span className="text-red-600">{row.aging} Hari</span>
                                            ) : (
                                              <span className="text-slate-500">—</span>
                                            )}
                                          </TableCell>
                                        </TableRow>
                                      )
                                    })}
                                  </TableBody>
                                </Table>
                              </div>
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  )
                })
              )}
            </TableBody>
          </Table>
          {tenantGroups.length > 0 && visibleCount < tenantGroups.length ? (
            <p className="border-t border-slate-100 bg-slate-50/80 px-3 py-2 text-center text-sm text-slate-500">
              Gulir ke bawah untuk memuat baris berikutnya
            </p>
          ) : null}
        </div>
        <PaymentStatusLegend />
      </CardContent>
    </Card>
  )
}
