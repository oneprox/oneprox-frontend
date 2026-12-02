'use client'

import { Columns3 } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * BUG-113: bar di atas tabel lebar. Mode ringkas menyembunyikan kolom bertanda
 * `col-extra` supaya tabel muat di layar; tombol menampilkan semua kolom.
 * Pakai bersama class wrapper dari `columnToggleWrapperClass`.
 */
export function ColumnToggleBar({
  showAll,
  onToggle,
  hiddenCount,
}: {
  showAll: boolean
  onToggle: () => void
  hiddenCount: number
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      <span>
        {showAll
          ? 'Semua kolom ditampilkan. Geser ke samping untuk melihat kolom lainnya.'
          : `Tampilan ringkas: ${hiddenCount} kolom detail disembunyikan.`}
      </span>
      <Button type="button" variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-xs" onClick={onToggle}>
        <Columns3 className="h-3.5 w-3.5" />
        {showAll ? 'Tampilan ringkas' : 'Tampilkan semua kolom'}
      </Button>
    </div>
  )
}

export function columnToggleWrapperClass(showAll: boolean): string {
  return showAll ? '' : '[&_.col-extra]:hidden'
}
