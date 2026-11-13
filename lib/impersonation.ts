'use client'

import { signIn } from 'next-auth/react'
import { apiClient, settingsApi, API_BASE_URL } from '@/lib/api'

// Kunci localStorage untuk menyimpan sesi superadmin asli selama impersonate
const ORIGINAL_TOKEN_KEY = 'impersonator_token'
const ORIGINAL_USER_KEY = 'impersonator_user_data'

/** Dibaca dari setting `impersonation_enabled` (menu Setting Options). */
export async function isImpersonationEnabled(): Promise<boolean> {
  const res = await settingsApi.getSettingByKey('impersonation_enabled')
  if (!res.success || !res.data) return false
  // Backend membungkus respons: { data: { key, value, ... }, message, status }
  const body = res.data as any
  const setting = body?.data && typeof body.data === 'object' ? body.data : body
  return String(setting?.value ?? '').trim().toLowerCase() === 'true'
}

type JwtPayload = { sub?: string; roleName?: string; impersonatedBy?: string; exp?: number }

export function decodeToken(token: string | null): JwtPayload | null {
  if (!token) return null
  try {
    const part = token.split('.')[1]
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'))
    return JSON.parse(json)
  } catch {
    return null
  }
}

export function getCurrentRoleName(): string {
  if (typeof window === 'undefined') return ''
  return (decodeToken(localStorage.getItem('auth_token'))?.roleName || '').toLowerCase()
}

/** True hanya untuk sesi super_admin asli (bukan sesi hasil impersonate). */
export function isRealSuperAdmin(): boolean {
  if (typeof window === 'undefined') return false
  const payload = decodeToken(localStorage.getItem('auth_token'))
  return (payload?.roleName || '').toLowerCase() === 'super_admin' && !payload?.impersonatedBy && !isImpersonating()
}

export function dashboardPathForRole(roleName: string): string {
  const r = (roleName || '').toLowerCase()
  if (r === 'admin' || r === 'super_admin') return '/dashboard'
  if (r === 'tenant') return '/dashboard-tenant'
  if (['worker', 'user', 'keamanan', 'kebersihan', 'security', 'cleaning'].includes(r)) return '/dashboard-worker'
  return '/welcome'
}

export function isImpersonating(): boolean {
  if (typeof window === 'undefined') return false
  return !!localStorage.getItem(ORIGINAL_TOKEN_KEY)
}

export function clearImpersonationState() {
  if (typeof window === 'undefined') return
  localStorage.removeItem(ORIGINAL_TOKEN_KEY)
  localStorage.removeItem(ORIGINAL_USER_KEY)
}

/**
 * Ganti token + data user aktif. Sidebar, izin menu, dan RouteGuard semuanya
 * diambil dari backend berdasarkan token ini, jadi setelah full reload menu
 * otomatis mengikuti role user yang aktif.
 */
async function switchSession(token: string, user: any) {
  localStorage.setItem('user_data', JSON.stringify(user))
  apiClient.setToken(token)
  // Perbarui sesi NextAuth (hanya untuk nama/foto di header). Jangan sampai
  // error di sini menghentikan proses reload — token sudah terganti.
  try {
    await signIn('credentials', { redirect: false, email: user?.email, password: '', token, user })
  } catch (e) {
    console.warn('[impersonation] NextAuth session update failed', e)
  }
}

export async function startImpersonation(userId: string): Promise<{ error?: string }> {
  if (!isRealSuperAdmin()) return { error: 'Hanya super_admin yang dapat login sebagai user lain' }

  const originalToken = localStorage.getItem('auth_token')
  const originalUser = localStorage.getItem('user_data')
  if (!originalToken) return { error: 'Sesi tidak ditemukan, silakan login ulang' }

  const res = await apiClient.post<{ token: string; user: any }>(`/api/auth/impersonate/${encodeURIComponent(userId)}`)
  if (!res.success || !res.data?.token) {
    return { error: res.error || 'Gagal login sebagai user' }
  }

  localStorage.setItem(ORIGINAL_TOKEN_KEY, originalToken)
  localStorage.setItem(ORIGINAL_USER_KEY, originalUser || 'null')
  await switchSession(res.data.token, res.data.user)

  // Full reload agar semua state/permission dimuat ulang dengan token baru
  window.location.href = dashboardPathForRole(decodeToken(res.data.token)?.roleName || '')
  return {}
}

export async function stopImpersonation(reason: 'manual' | 'expired' = 'manual'): Promise<void> {
  const originalToken = localStorage.getItem(ORIGINAL_TOKEN_KEY)
  const originalUserRaw = localStorage.getItem(ORIGINAL_USER_KEY)

  // Catat akhir sesi di backend (pakai token impersonate). Sengaja tidak lewat
  // apiClient supaya 401 (token sudah habis) tidak memicu redirect ke login.
  const impersonatedToken = localStorage.getItem('auth_token')
  if (impersonatedToken) {
    try {
      await fetch(`${API_BASE_URL}/api/auth/impersonate/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${impersonatedToken}` },
        body: JSON.stringify({ reason }),
      })
    } catch { /* best-effort */ }
  }

  clearImpersonationState()

  if (!originalToken) {
    window.location.href = '/auth/login'
    return
  }
  let originalUser: any = null
  try { originalUser = originalUserRaw ? JSON.parse(originalUserRaw) : null } catch { /* ignore */ }

  await switchSession(originalToken, originalUser)
  window.location.href = '/users'
}
