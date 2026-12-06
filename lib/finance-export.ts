import type { FinancialTableData } from '@/lib/api'
import {
  PAYMENT_STATUS_LABEL,
  groupByTenant,
  normalizePaymentStatus,
  summarizeByAsset,
} from '@/lib/finance-recap'

const RUPIAH_FORMAT = '"Rp" #,##0'

/**
 * BUG-106: download rekap finance tagihan semua tenant (.xlsx) dengan tiga sheet:
 * Rekap per Tenant, Detail Tagihan, Rekap per Aset.
 * exceljs di-load saat tombol diklik supaya tidak membebani halaman.
 */
export async function downloadFinanceRecapExcel(
  rows: FinancialTableData[],
  contractByTenantId: Map<string, number>,
  fileLabel = 'semua-aset'
): Promise<void> {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  wb.created = new Date()

  const groups = groupByTenant(rows, contractByTenantId)

  const tenantSheet = wb.addWorksheet('Rekap per Tenant')
  tenantSheet.columns = [
    { header: 'No', key: 'no', width: 6 },
    { header: 'Tenant', key: 'nama', width: 36 },
    { header: 'Aset', key: 'aset', width: 32 },
    { header: 'Unit', key: 'unit', width: 22 },
    { header: 'Status', key: 'status', width: 16 },
    { header: 'Nilai Kontrak', key: 'contractValue', width: 18, style: { numFmt: RUPIAH_FORMAT } },
    { header: 'Nilai Tunggakan', key: 'arrears', width: 18, style: { numFmt: RUPIAH_FORMAT } },
    { header: 'Sudah Dibayar', key: 'paid', width: 18, style: { numFmt: RUPIAH_FORMAT } },
    { header: 'Outstanding Piutang', key: 'receivable', width: 20, style: { numFmt: RUPIAH_FORMAT } },
    { header: 'Aging Maks. (hari)', key: 'maxAging', width: 16 },
  ]
  groups.forEach((g, i) =>
    tenantSheet.addRow({
      no: i + 1,
      nama: g.nama,
      aset: g.aset,
      unit: g.unit,
      status: PAYMENT_STATUS_LABEL[g.status],
      contractValue: g.contractValue,
      arrears: g.arrears,
      paid: g.paid,
      receivable: g.receivable,
      maxAging: g.maxAging || null,
    })
  )

  const detailSheet = wb.addWorksheet('Detail Tagihan')
  detailSheet.columns = [
    { header: 'No', key: 'no', width: 6 },
    { header: 'Tenant', key: 'nama', width: 36 },
    { header: 'Aset', key: 'aset', width: 32 },
    { header: 'Unit', key: 'unit', width: 22 },
    { header: 'No. Invoice', key: 'nomorInvoice', width: 22 },
    { header: 'Tgl. Invoice', key: 'tanggalInvoice', width: 18 },
    { header: 'Periode', key: 'periodeTagihan', width: 16 },
    { header: 'No. SPK', key: 'nomorSpk', width: 16 },
    { header: 'Jatuh Tempo', key: 'jatuhTempo', width: 18 },
    { header: 'Status', key: 'status', width: 16 },
    { header: 'Nilai Invoice', key: 'nilaiInvoice', width: 18, style: { numFmt: RUPIAH_FORMAT } },
    { header: 'Sudah Dibayar', key: 'paid', width: 18, style: { numFmt: RUPIAH_FORMAT } },
    { header: 'Sisa Tagihan', key: 'receivable', width: 18, style: { numFmt: RUPIAH_FORMAT } },
    { header: 'Tunggakan', key: 'arrears', width: 18, style: { numFmt: RUPIAH_FORMAT } },
    { header: 'Aging (hari)', key: 'aging', width: 12 },
    { header: 'Catatan', key: 'catatan', width: 30 },
  ]
  let n = 0
  for (const g of groups) {
    for (const r of g.logs) {
      n += 1
      detailSheet.addRow({
        no: n,
        nama: r.nama,
        aset: r.aset,
        unit: r.unit,
        nomorInvoice: r.nomorInvoice || '-',
        tanggalInvoice: r.tanggalInvoice || '-',
        periodeTagihan: r.periodeTagihan || '-',
        nomorSpk: r.nomorSpk || '-',
        jatuhTempo: r.jatuhTempo || '-',
        status: PAYMENT_STATUS_LABEL[normalizePaymentStatus(r)],
        nilaiInvoice: r.nilaiInvoice,
        paid: r.paidAmount ?? 0,
        receivable: r.receivableAmount ?? 0,
        arrears: r.outstandingAmount ?? 0,
        aging: r.aging || null,
        catatan: r.catatan && r.catatan !== '-' ? r.catatan : '',
      })
    }
  }

  const assetSheet = wb.addWorksheet('Rekap per Aset')
  assetSheet.columns = [
    { header: 'Aset', key: 'aset', width: 36 },
    { header: 'Jumlah Tenant', key: 'tenantCount', width: 14 },
    { header: 'Nilai Kontrak', key: 'contractValue', width: 20, style: { numFmt: RUPIAH_FORMAT } },
    { header: 'Nilai Tunggakan', key: 'arrears', width: 20, style: { numFmt: RUPIAH_FORMAT } },
    { header: 'Sudah Dibayar', key: 'paid', width: 20, style: { numFmt: RUPIAH_FORMAT } },
    { header: 'Outstanding Piutang', key: 'receivable', width: 22, style: { numFmt: RUPIAH_FORMAT } },
  ]
  const assets = summarizeByAsset(groups)
  assets.forEach((a) => assetSheet.addRow(a))
  const total = assetSheet.addRow({
    aset: 'TOTAL',
    tenantCount: assets.reduce((s, a) => s + a.tenantCount, 0),
    contractValue: assets.reduce((s, a) => s + a.contractValue, 0),
    arrears: assets.reduce((s, a) => s + a.arrears, 0),
    paid: assets.reduce((s, a) => s + a.paid, 0),
    receivable: assets.reduce((s, a) => s + a.receivable, 0),
  })
  total.font = { bold: true }

  for (const ws of [tenantSheet, detailSheet, assetSheet]) {
    ws.getRow(1).font = { bold: true }
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } }
    ws.views = [{ state: 'frozen', ySplit: 1 }]
  }

  const buffer = await wb.xlsx.writeBuffer()
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const today = new Date().toISOString().slice(0, 10)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `rekap-finance-${fileLabel}-${today}.xlsx`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

/** Data mentah rekap: baris tagihan + nilai kontrak per tenant (termasuk PPN). */
export async function loadFinanceRecapData(assetId?: string): Promise<{
  rows: FinancialTableData[]
  contractByTenantId: Map<string, number>
}> {
  const { dashboardApi, tenantsApi } = await import('@/lib/api')
  const [financialRes, tenantRes] = await Promise.all([
    dashboardApi.getFinancialTable(assetId),
    tenantsApi.getTenants({ limit: 10000, offset: 0, ...(assetId ? { asset_id: assetId } : {}) }),
  ])
  const unwrap = <T,>(payload: unknown): T[] => {
    if (Array.isArray(payload)) return payload as T[]
    if (payload && typeof payload === 'object' && 'data' in payload) {
      const inner = (payload as { data: unknown }).data
      if (Array.isArray(inner)) return inner as T[]
    }
    return []
  }
  const rows = financialRes.success ? unwrap<FinancialTableData>(financialRes.data) : []
  const contractByTenantId = new Map<string, number>()
  if (tenantRes.success) {
    for (const t of unwrap<{ id?: string; rent_price?: number; ppn?: number; total_price?: number }>(
      tenantRes.data
    )) {
      if (!t.id) continue
      const total = Number(t.total_price) || 0
      contractByTenantId.set(
        t.id,
        total > 0 ? total : (Number(t.rent_price) || 0) + (Number(t.ppn) || 0)
      )
    }
  }
  return { rows, contractByTenantId }
}
