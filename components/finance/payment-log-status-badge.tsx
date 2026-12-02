import type { TenantPaymentLog } from '@/lib/api'

/** BUG-105: Total Tagihan - PPh yang harus dibayar tenant. */
export function paymentAmountDue(payment: TenantPaymentLog): number {
  const billing = Number(payment.billing_amount) || 0
  const total = billing > 0 ? billing : Number(payment.amount) || 0
  return Math.max(0, total - (Number(payment.pph) || 0))
}

export function isPaymentPartiallyPaid(payment: TenantPaymentLog): boolean {
  if (payment.status === 1) return false
  const paid = Number(payment.paid_amount) || 0
  const due = paymentAmountDue(payment)
  return paid > 0 && due > 0 && paid + 1 < due
}

/**
 * BUG-103: jumlah hari lewat jatuh tempo, hanya untuk tagihan belum lunas yang
 * sudah punya nomor invoice (selaras dengan aging di dashboard Financial).
 */
export function paymentAgingDays(payment: TenantPaymentLog): number {
  if (payment.status === 1 || !payment.invoice_number?.trim() || !payment.payment_deadline) return 0
  const due = new Date(payment.payment_deadline)
  if (Number.isNaN(due.getTime())) return 0
  const dueDay = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime()
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  return Math.max(0, Math.round((today - dueDay) / 86400000))
}

export function PaymentLogStatusBadge({ payment }: { payment: TenantPaymentLog }) {
  const base = 'px-2 py-1 rounded text-xs font-medium border whitespace-nowrap'
  if (payment.status === 1) {
    return <span className={`${base} bg-green-600/15 text-green-600 border-green-600`}>Paid</span>
  }
  if (payment.status === 2) {
    return <span className={`${base} bg-red-600/15 text-red-600 border-red-600`}>Expired</span>
  }
  if (isPaymentPartiallyPaid(payment)) {
    return <span className={`${base} bg-sky-600/15 text-sky-700 border-sky-600`}>Paid Partial</span>
  }
  return <span className={`${base} bg-yellow-600/15 text-yellow-600 border-yellow-600`}>Unpaid</span>
}
