'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Loader2, UserCheck } from 'lucide-react'
import { decodeToken, isImpersonating, stopImpersonation } from '@/lib/impersonation'

export function ImpersonationBanner() {
  const [active, setActive] = useState(false)
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [leaving, setLeaving] = useState(false)

  // Jika akun aktif berganti di tab lain (mulai/selesai login as), muat ulang
  // tab ini supaya sidebar & izin menu ikut user yang sedang aktif
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'auth_token' && e.oldValue !== e.newValue) {
        window.location.reload()
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  useEffect(() => {
    if (!isImpersonating()) return
    setActive(true)
    try {
      const user = JSON.parse(localStorage.getItem('user_data') || 'null')
      setName(user?.name || user?.email || '')
    } catch { /* ignore */ }
    const payload = decodeToken(localStorage.getItem('auth_token'))
    setRole(payload?.roleName || '')

    // Token impersonate berumur pendek: otomatis kembali ke superadmin sesaat
    // sebelum habis (supaya akhir sesi masih bisa dicatat dengan token yang valid)
    if (payload?.exp) {
      const ms = payload.exp * 1000 - Date.now() - 5000
      if (ms <= 0) {
        stopImpersonation('expired')
        return
      }
      const t = setTimeout(() => stopImpersonation('expired'), ms)
      return () => clearTimeout(t)
    }
  }, [])

  if (!active) return null

  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-400 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <div className="flex items-center gap-2">
        <UserCheck className="h-4 w-4 shrink-0" />
        <span>
          Mode tester: sedang login sebagai <strong>{name}</strong>
          {role ? ` (${role})` : ''}. Semua aksi tercatat atas nama user ini.
        </span>
      </div>
      <Button
        size="sm"
        variant="outline"
        className="border-amber-500 bg-white"
        disabled={leaving}
        onClick={() => {
          setLeaving(true)
          stopImpersonation('manual')
        }}
      >
        {leaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        Kembali ke Superadmin
      </Button>
    </div>
  )
}
