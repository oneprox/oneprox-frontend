'use client'

import { useEffect, useState } from 'react'
import { Download, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { Button } from '@/components/ui/button'
import { getAuthRoleName } from '@/lib/auth-utils'
import { downloadFinanceRecapExcel, loadFinanceRecapData } from '@/lib/finance-export'

/**
 * BUG-106: tombol download rekap finance (.xlsx) untuk halaman Tenant.
 * Hanya tampil untuk admin & super_admin. assetId 'all' / kosong = semua aset.
 */
export default function FinanceRecapDownloadButton({
  assetId,
  assetName,
}: {
  assetId?: string
  assetName?: string
}) {
  const [allowed, setAllowed] = useState(false)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    const role = (getAuthRoleName() || '').toLowerCase()
    setAllowed(role === 'admin' || role === 'super_admin')
  }, [])

  if (!allowed) return null

  const handleClick = async () => {
    try {
      setDownloading(true)
      const filterAsset = assetId && assetId !== 'all' ? assetId : undefined
      const { rows, contractByTenantId } = await loadFinanceRecapData(filterAsset)
      if (rows.length === 0) {
        toast.error('Tidak ada data tagihan untuk di-download')
        return
      }
      const label = filterAsset
        ? (assetName || 'aset').toLowerCase().replace(/[^a-z0-9]+/g, '-')
        : 'semua-aset'
      await downloadFinanceRecapExcel(rows, contractByTenantId, label)
    } catch (err) {
      console.error('Error downloading finance recap:', err)
      toast.error('Gagal membuat file Excel')
    } finally {
      setDownloading(false)
    }
  }

  return (
    <Button variant="outline" onClick={handleClick} disabled={downloading} className="gap-2">
      {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
      Rekap Finance (Excel)
    </Button>
  )
}
