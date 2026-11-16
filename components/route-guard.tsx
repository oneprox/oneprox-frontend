'use client'

import { useCallback, useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { usersApi } from '@/lib/api'
import { showToast } from '@/lib/toast'

// Routes yang tidak perlu di-check (public routes atau routes khusus)
const EXCLUDED_ROUTES = [
  '/tasks',
  '/work',
  '/auth',
  '/welcome',
  '/view-profile',
  '/menus',
]

// Jeda sebelum mencoba ulang saat server error/sibuk (ms)
const RETRY_DELAYS = [1000, 2500]

type AccessStatus = 'checking' | 'granted' | 'denied' | 'error'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function isExcludedRoute(pathname: string) {
  return EXCLUDED_ROUTES.some(route => pathname === route || pathname.startsWith(route + '/'))
}

export function RouteGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const [status, setStatus] = useState<AccessStatus>('checking')
  const [attempt, setAttempt] = useState(0) // dinaikkan oleh tombol "Coba Lagi"

  const retry = useCallback(() => setAttempt(a => a + 1), [])

  useEffect(() => {
    let cancelled = false

    const checkAccess = async () => {
      if (isExcludedRoute(pathname)) {
        setStatus('granted')
        return
      }

      setStatus('checking')

      // Backend selalu membalas 200 + { hasAccess } untuk hasil cek yang valid.
      // Respons tidak sukses (500/502/504/timeout pool DB) berarti server sedang
      // bermasalah/sibuk — BUKAN berarti user tidak punya akses. Coba ulang dulu.
      for (let i = 0; i <= RETRY_DELAYS.length; i++) {
        try {
          const response = await usersApi.checkMenuAccess(pathname)
          if (cancelled) return

          if (response.success) {
            const responseData = response.data as any
            if (responseData?.data?.hasAccess) {
              setStatus('granted')
            } else {
              setStatus('denied')
              showToast.error('Anda tidak memiliki akses ke halaman ini')
            }
            return
          }

          // 401 sudah ditangani apiClient (redirect ke login) — jangan tampilkan error
          if (response.error?.startsWith('Unauthorized')) return

          console.warn('[RouteGuard] Access check failed, attempt', i + 1, response.error)
        } catch (error) {
          if (cancelled) return
          console.warn('[RouteGuard] Access check error, attempt', i + 1, error)
        }

        if (i < RETRY_DELAYS.length) {
          await sleep(RETRY_DELAYS[i])
          if (cancelled) return
        }
      }

      setStatus('error')
    }

    checkAccess()
    return () => {
      cancelled = true
    }
  }, [pathname, attempt])

  if (status === 'checking') {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    )
  }

  if (status === 'error') {
    return (
      <div className="flex items-center justify-center min-h-screen bg-neutral-100 dark:bg-[#1e2734]">
        <div className="text-center p-8">
          <div className="mb-4">
            <svg
              className="mx-auto h-16 w-16 text-amber-500"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
              />
            </svg>
          </div>
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">
            Server Sedang Sibuk
          </h2>
          <p className="text-gray-600 dark:text-gray-400 mb-6">
            Halaman belum bisa dimuat. Silakan coba lagi beberapa saat.
          </p>
          <button
            type="button"
            onClick={retry}
            className="inline-flex items-center justify-center rounded-md bg-primary px-5 py-2 text-sm font-medium text-white hover:opacity-90"
          >
            Coba Lagi
          </button>
        </div>
      </div>
    )
  }

  if (status === 'denied') {
    return (
      <div className="flex items-center justify-center min-h-screen bg-neutral-100 dark:bg-[#1e2734]">
        <div className="text-center p-8">
          <div className="mb-4">
            <svg
              className="mx-auto h-16 w-16 text-red-500"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
          </div>
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">
            Akses Ditolak
          </h2>
          <p className="text-gray-600 dark:text-gray-400 mb-4">
            Anda tidak memiliki akses ke halaman ini.
          </p>
          <p className="text-sm text-gray-500 dark:text-gray-500">
            Silakan hubungi administrator jika Anda memerlukan akses.
          </p>
        </div>
      </div>
    )
  }

  return <>{children}</>
}
