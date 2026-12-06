import type { TenantPaymentLog } from '@/lib/api'

/** Selisih pembulatan rupiah yang masih dianggap lunas (selaras dengan backend). */
const FULL_PAYMENT_TOLERANCE = 1

/** BUG-105: Total Tagihan - PPh yang harus dibayar tenant. */
export function paymentAmountDue(payment: TenantPaymentLog): number {
  const billing = Number(payment.billing_amount) || 0
  const total = billing > 0 ? billing : Number(payment.amount) || 0
  return Math.max(0, total - (Number(payment.pph) || 0))
}

function paidOf(payment: TenantPaymentLog): number {
  return Math.max(0, Number(payment.paid_amount) || 0)
}

/**
 * Lunas bila pembayaran menutup nilai yang harus dibayar. Data lama yang ditandai
 * paid tanpa catatan jumlah bayar tetap dianggap lunas (tidak ada angka pembanding).
 */
export function isPaymentFullyPaid(payment: TenantPaymentLog): boolean {
  const paid = paidOf(payment)
  if (paid <= 0) return payment.status === 1
  const due = paymentAmountDue(payment)
  if (due <= 0) return true
  return paid + FULL_PAYMENT_TOLERANCE >= due
}

/**
 * Dibayar sebagian: ada pembayaran tetapi belum menutup nilai tagihan — termasuk
 * data lama yang di DB ditandai paid padahal jumlah bayarnya kurang.
 */
export function isPaymentPartiallyPaid(payment: TenantPaymentLog): boolean {
  const paid = paidOf(payment)
  if (paid <= 0) return false
  const due = paymentAmountDue(payment)
  return due > 0 && paid + FULL_PAYMENT_TOLERANCE < due
}

/** Sisa tagihan: nilai yang harus dibayar - yang sudah dibayar. */
export function paymentRemaining(payment: TenantPaymentLog): number {
  if (isPaymentFullyPaid(payment)) return 0
  return Math.max(0, paymentAmountDue(payment) - paidOf(payment))
}

function toDayMs(value: string | Date): number | null {
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return null
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/**
 * BUG-103: keterlambatan tagihan dalam hari, dihitung dari jatuh tempo ke tanggal
 * bayar (jatuh tempo 22 Des, dibayar 25 Des = 3 hari). Dibayar sebelum/tepat jatuh
 * tempo = 0. Belum ada tanggal bayar = dihitung sampai hari ini, kecuali tagihan
 * sudah lunas tanpa catatan tanggal bayar. Hanya untuk tagihan ber-nomor invoice.
 */
export function paymentAgingDays(payment: TenantPaymentLog): number {
  if (!payment.invoice_number?.trim() || !payment.payment_deadline) return 0
  const dueDay = toDayMs(payment.payment_deadline)
  if (dueDay === null) return 0

  let referenceDay: number | null = null
  if (payment.payment_date) {
    referenceDay = toDayMs(payment.payment_date)
  }
  if (referenceDay === null) {
    if (isPaymentFullyPaid(payment)) return 0
    referenceDay = toDayMs(new Date())
  }
  if (referenceDay === null) return 0

  return Math.max(0, Math.round((referenceDay - dueDay) / 86400000))
}

export function PaymentLogStatusBadge({ payment }: { payment: TenantPaymentLog }) {
  const base = 'px-2 py-1 rounded text-xs font-medium border whitespace-nowrap'
  if (isPaymentPartiallyPaid(payment)) {
    return <span className={`${base} bg-sky-600/15 text-sky-700 border-sky-600`}>Paid Partial</span>
  }
  if (isPaymentFullyPaid(payment)) {
    return <span className={`${base} bg-green-600/15 text-green-600 border-green-600`}>Paid</span>
  }
  if (payment.status === 2) {
    return <span className={`${base} bg-red-600/15 text-red-600 border-red-600`}>Expired</span>
  }
  return <span className={`${base} bg-yellow-600/15 text-yellow-600 border-yellow-600`}>Unpaid</span>
}
