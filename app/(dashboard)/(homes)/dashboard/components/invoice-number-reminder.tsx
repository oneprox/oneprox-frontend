'use client'

import { useEffect, useState } from 'react'
import { FileWarning, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { dashboardApi, tenantsApi, type InvoiceNumberReminder as ReminderRow } from '@/lib/api'
import { getAuthRoleName } from '@/lib/auth-utils'
import LoadingSkeleton from '@/components/loading-skeleton'

interface InvoiceNumberReminderProps {
  selectedAssetId?: string
}

/** Backend createResponse: { data, message, status } */
function normalizeList(payload: unknown): ReminderRow[] {
  if (Array.isArray(payload)) return payload as ReminderRow[]
  if (payload && typeof payload === 'object' && 'data' in payload) {
    const inner = (payload as { data: unknown }).data
    if (Array.isArray(inner)) return inner as ReminderRow[]
  }
  return []
}

function formatRupiah(value: number): string {
  const n = Number.isFinite(value) ? Math.round(value) : 0
  return `Rp ${n.toLocaleString('id-ID')}`
}

/** Tanggal hari ini (WIB) untuk input type="date". */
function todayDateInputValue(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
  return parts
}

function DueLabel({ days }: { days: number | null }) {
  if (days === null) {
    return <span className="text-slate-500">—</span>
  }
  if (days < 0) {
    return <span className="font-semibold text-red-600">Lewat {Math.abs(days)} hari</span>
  }
  if (days === 0) {
    return <span className="font-semibold text-red-600">Hari ini</span>
  }
  return (
    <span className={days <= 7 ? 'font-semibold text-amber-700' : 'text-slate-700'}>
      {days} hari lagi
    </span>
  )
}

/**
 * BUG-101: daftar tagihan yang belum punya nomor invoice, mulai 1 bulan sebelum
 * jatuh tempo. Hanya untuk admin & super_admin (tim finance).
 */
export default function InvoiceNumberReminder({ selectedAssetId = 'all' }: InvoiceNumberReminderProps) {
  const [allowed, setAllowed] = useState<boolean | null>(null)
  const [rows, setRows] = useState<ReminderRow[]>([])
  const [loading, setLoading] = useState(true)
  // Default: hanya tagihan yang jatuh tempo <= 1 bulan lagi (atau sudah lewat).
  const [showAll, setShowAll] = useState(false)

  // Form nomor invoice diisi langsung di dashboard (tanpa pindah ke halaman tenant)
  const [editing, setEditing] = useState<ReminderRow | null>(null)
  const [invoiceNumber, setInvoiceNumber] = useState('')
  const [invoiceDate, setInvoiceDate] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const openForm = (row: ReminderRow) => {
    setEditing(row)
    setInvoiceNumber('')
    setInvoiceDate(todayDateInputValue())
    setFormError(null)
  }

  const closeForm = () => {
    if (saving) return
    setEditing(null)
    setFormError(null)
  }

  const handleSave = async () => {
    if (!editing) return
    const nomor = invoiceNumber.trim()
    if (!nomor) {
      setFormError('Nomor invoice wajib diisi')
      return
    }
    if (!invoiceDate) {
      setFormError('Tanggal invoice wajib diisi')
      return
    }

    setSaving(true)
    setFormError(null)
    try {
      const res = await tenantsApi.updateTenantPayment(editing.tenantId, editing.id, {
        invoice_number: nomor,
        invoice_date: invoiceDate,
      })
      if (!res.success) {
        setFormError(res.error || res.message || 'Gagal menyimpan nomor invoice')
        return
      }
      // Tagihan ini sudah punya nomor invoice → keluar dari daftar reminder
      setRows((prev) => prev.filter((r) => String(r.id) !== String(editing.id)))
      setEditing(null)
      toast.success(`Nomor invoice ${nomor} tersimpan untuk ${editing.nama}`)
    } catch (err) {
      console.error('Error saving invoice number:', err)
      setFormError('Gagal menyimpan nomor invoice')
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    const role = getAuthRoleName()
    setAllowed(role === 'admin' || role === 'super_admin')
  }, [])

  useEffect(() => {
    if (!allowed) return
    let cancelled = false
    const load = async () => {
      setLoading(true)
      try {
        const res = await dashboardApi.getInvoiceNumberReminders(
          selectedAssetId !== 'all' ? selectedAssetId : undefined,
          showAll
        )
        if (!cancelled) setRows(res.success ? normalizeList(res.data) : [])
      } catch (err) {
        console.error('Error loading invoice number reminders:', err)
        if (!cancelled) setRows([])
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [allowed, selectedAssetId, showAll])

  if (!allowed) return null
  if (loading) return <LoadingSkeleton height="h-40" text="Memuat reminder nomor invoice..." />

  return (
    <Card className="border border-amber-200 shadow-sm">
      <CardHeader className="space-y-1 pb-4">
        <CardTitle className="flex items-center gap-2 text-xl font-bold tracking-tight text-slate-900">
          <FileWarning className="h-5 w-5 text-amber-600" aria-hidden />
          Nomor Invoice Belum Diisi
          {rows.length > 0 ? (
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-sm font-semibold text-amber-800">
              {rows.length}
            </span>
          ) : null}
        </CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base text-slate-500">
          <span>
            {showAll
              ? 'Semua tagihan yang belum memiliki nomor invoice, satu baris per tagihan.'
              : 'Tagihan yang jatuh tempo dalam 1 bulan (atau sudah lewat) dan belum memiliki nomor invoice.'}
          </span>
          <Button
            type="button"
            variant="link"
            className="h-auto p-0 text-base font-semibold text-blue-600"
            onClick={() => setShowAll((v) => !v)}
          >
            {showAll ? 'Tampilkan 1 bulan sebelum jatuh tempo' : 'Tampilkan semua tagihan'}
          </Button>
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-base text-muted-foreground">
            {showAll
              ? 'Semua tagihan sudah memiliki nomor invoice.'
              : 'Semua tagihan yang mendekati jatuh tempo sudah memiliki nomor invoice.'}
          </p>
        ) : (
          <div className="max-h-[380px] overflow-auto overscroll-contain rounded-lg border border-slate-100 [&_[data-slot=table-container]]:overflow-visible">
            <Table className="w-full min-w-[720px] table-auto">
              <TableHeader className="sticky top-0 z-10 bg-white">
                <TableRow className="border-b border-slate-100 hover:bg-transparent">
                  <TableHead className="w-11 text-xs font-semibold uppercase tracking-wider text-slate-500">No</TableHead>
                  <TableHead className="min-w-[160px] text-xs font-semibold uppercase tracking-wider text-slate-500">Tenant</TableHead>
                  <TableHead className="min-w-[10rem] text-xs font-semibold uppercase tracking-wider text-slate-500">Aset / Unit</TableHead>
                  <TableHead className="min-w-[9rem] text-xs font-semibold uppercase tracking-wider text-slate-500">Tagihan</TableHead>
                  <TableHead className="w-40 text-right text-xs font-semibold uppercase tracking-wider text-slate-500">Nilai</TableHead>
                  <TableHead className="w-40 whitespace-nowrap text-xs font-semibold uppercase tracking-wider text-slate-500">Jatuh tempo</TableHead>
                  <TableHead className="w-32 whitespace-nowrap text-xs font-semibold uppercase tracking-wider text-slate-500">Sisa waktu</TableHead>
                  <TableHead className="w-[150px] text-xs font-semibold uppercase tracking-wider text-slate-500">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row, idx) => (
                  <TableRow key={row.id} className="border-b border-slate-100 last:border-0">
                    <TableCell className="text-center text-base text-slate-600">{idx + 1}</TableCell>
                    <TableCell className="break-words text-base font-semibold whitespace-normal text-slate-900">
                      {row.nama}
                    </TableCell>
                    <TableCell className="break-words text-sm whitespace-normal text-slate-700">
                      <div>{row.aset}</div>
                      <div className="text-slate-500">{row.unit}</div>
                    </TableCell>
                    <TableCell className="break-words text-sm whitespace-normal text-slate-700">
                      <div>{row.deskripsi}</div>
                      {row.periodeTagihan && row.periodeTagihan !== '-' ? (
                        <div className="text-slate-500">{row.periodeTagihan}</div>
                      ) : null}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right text-base font-bold tabular-nums text-slate-900">
                      {formatRupiah(row.nilaiInvoice)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm text-slate-700">{row.jatuhTempo}</TableCell>
                    <TableCell className="whitespace-nowrap text-sm">
                      {row.isPaid ? (
                        <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800">
                          Sudah dibayar
                        </span>
                      ) : (
                        <DueLabel days={row.daysUntilDue} />
                      )}
                    </TableCell>
                    <TableCell>
                      <Button
                        type="button"
                        size="sm"
                        className="h-8 rounded-md bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700"
                        onClick={() => openForm(row)}
                      >
                        Isi No. Invoice
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) closeForm()
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Isi Nomor Invoice</DialogTitle>
            <DialogDescription>
              {editing ? (
                <>
                  {editing.nama} — {editing.deskripsi}
                  {editing.periodeTagihan && editing.periodeTagihan !== '-'
                    ? ` (${editing.periodeTagihan})`
                    : ''}
                  <br />
                  Jatuh tempo {editing.jatuhTempo} · {formatRupiah(editing.nilaiInvoice)}
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="reminder-invoice-number">
                Nomor Invoice <span className="text-red-500">*</span>
              </Label>
              <Input
                id="reminder-invoice-number"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                placeholder="Contoh: INV/2026/XII/001"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleSave()
                  }
                }}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="reminder-invoice-date">
                Tanggal Invoice <span className="text-red-500">*</span>
              </Label>
              <Input
                id="reminder-invoice-date"
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
              />
            </div>
            {formError ? <p className="text-sm font-medium text-red-600">{formError}</p> : null}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={closeForm} disabled={saving}>
              Batal
            </Button>
            <Button type="button" onClick={handleSave} disabled={saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Simpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
