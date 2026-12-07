'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { Field, Input } from '@/components/ui/Field'
import ProductCatalogModal from '@/components/ProductCatalogModal'
import { formatCislo, formatDate, formatDateTime } from '@/lib/format'

export type Uzivatel = { id: string; jmeno: string }

export type PrevodkaWeb = {
  id: string
  cislo: string
  typ: 'NALOZENI' | 'VRACENI' | 'ZADOST'
  stav: 'ZADOST' | 'ODESLANO' | 'VYDANO' | 'PRIJATO' | 'ZAMITNUTO'
  zdroj: string
  cil: string
  zdrojVozidloId: string | null
  cilVozidloId: string | null
  poznamka: string | null
  duvodZamitnuti: string | null
  vytvoril: Uzivatel
  vyridil: Uzivatel | null
  vytvoreno: string
  vyrizeno: string | null
  polozky: { id: string; productId: string | null; nazev: string; mnozstvi: number; jednotka: string }[]
}

export const PREVODKA_TYP: Record<PrevodkaWeb['typ'], string> = {
  NALOZENI: 'Naložení do auta',
  ZADOST: 'Žádost o doplnění',
  VRACENI: 'Vrácení na sklad',
}

export const PREVODKA_STAV: Record<PrevodkaWeb['stav'], { label: string; cls: string }> = {
  ZADOST: { label: 'Čeká na vydání', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300' },
  ODESLANO: { label: 'Čeká na přijetí', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300' },
  VYDANO: { label: 'Vydáno', cls: 'bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300' },
  PRIJATO: { label: 'Přijato', cls: 'bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300' },
  ZAMITNUTO: { label: 'Zamítnuto', cls: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300' },
}

export const fmtQty = (n: number) => formatCislo(Math.round(n * 1000) / 1000)
export const fmtDatum = (iso: string) => formatDate(iso)
export const fmtDatumCas = (iso: string) => formatDateTime(iso)

/** fetch JSON s českou chybou v toastu; vrací null při chybě. */
export async function api<T = unknown>(url: string, method = 'GET', body?: unknown): Promise<T | null> {
  try {
    const res = await fetch(url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      toast.error((data as { error?: string }).error ?? 'Akce se nepovedla')
      return null
    }
    return data as T
  } catch {
    toast.error('Nepodařilo se spojit se serverem')
    return null
  }
}

export type MaterialRadek = { productId: string; nazev: string; jednotka: string; mnozstvi: string; max?: number }

/**
 * Výběr materiálu pro převodku. `zdroj` = 'katalog' (naložení z hlavního skladu —
 * výběr z katalogu) nebo seznam zásoby auta (vyložení — jen co v autě je, s maximem).
 */
export function MaterialDialog({
  title, popis, zdroj, potvrdit, onClose, onSubmit,
}: {
  title: string
  popis?: string
  zdroj: 'katalog' | { productId: string; nazev: string; jednotka: string; mnozstvi: number }[]
  potvrdit: string
  onClose: () => void
  onSubmit: (polozky: { productId: string; mnozstvi: number }[], poznamka: string) => Promise<boolean>
}) {
  const [rows, setRows] = useState<MaterialRadek[]>(
    zdroj === 'katalog' ? [] : zdroj.map(z => ({ productId: z.productId, nazev: z.nazev, jednotka: z.jednotka, mnozstvi: '', max: z.mnozstvi })),
  )
  const [katalog, setKatalog] = useState(zdroj === 'katalog')
  const [poznamka, setPoznamka] = useState('')
  const [loading, setLoading] = useState(false)

  const vybrane = rows.filter(r => Number(r.mnozstvi) > 0)

  if (katalog) {
    return (
      <ProductCatalogModal
        onClose={() => (rows.length ? setKatalog(false) : onClose())}
        onAdd={items => {
          setRows(prev => {
            const known = new Set(prev.map(r => r.productId))
            return [...prev, ...items.filter(i => !known.has(i.productId)).map(i => ({
              productId: i.productId, nazev: i.kod ? `${i.kod} ${i.nazev}` : i.nazev, jednotka: i.jednotka ?? 'ks', mnozstvi: String(i.mnozstvi || 1),
            }))]
          })
          setKatalog(false)
        }}
      />
    )
  }

  async function submit() {
    setLoading(true)
    const ok = await onSubmit(vybrane.map(r => ({ productId: r.productId, mnozstvi: Number(r.mnozstvi) })), poznamka)
    setLoading(false)
    if (ok) onClose()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Zrušit</Button>
          <Button onClick={submit} loading={loading} disabled={!vybrane.length}>{potvrdit}{vybrane.length ? ` (${vybrane.length})` : ''}</Button>
        </>
      }
    >
      <div className="space-y-3">
        {popis && <p className="text-sm text-muted">{popis}</p>}
        {zdroj === 'katalog' && (
          <Button variant="link" size="sm" onClick={() => setKatalog(true)}>+ Přidat z katalogu</Button>
        )}
        {rows.length === 0 ? (
          <p className="text-sm text-muted py-6 text-center">{zdroj === 'katalog' ? 'Zatím nic vybráno.' : 'V autě nic není.'}</p>
        ) : (
          <div className="divide-y divide-line border border-line rounded-lg">
            {rows.map((r, i) => (
              <div key={r.productId} className="flex items-center gap-3 px-3 py-2">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-fg truncate">{r.nazev}</p>
                  {r.max !== undefined && <p className="text-xs text-muted">v autě {fmtQty(r.max)} {r.jednotka}</p>}
                </div>
                <div className="flex items-center gap-1 w-36">
                  <Input
                    kind="cislo"
                    aria-label={`Množství ${r.nazev}`}
                    value={r.mnozstvi}
                    placeholder="0"
                    onChange={e => setRows(prev => prev.map((x, idx) => (idx === i ? { ...x, mnozstvi: e.target.value.replace(',', '.') } : x)))}
                    className="text-right"
                  />
                  <span className="text-xs text-muted w-8">{r.jednotka}</span>
                </div>
                {r.max !== undefined ? (
                  <Button variant="ghost" size="sm" onClick={() => setRows(prev => prev.map((x, idx) => (idx === i ? { ...x, mnozstvi: String(x.max) } : x)))}>Vše</Button>
                ) : (
                  <Button variant="ghost" size="sm" aria-label="Odebrat" onClick={() => setRows(prev => prev.filter((_, idx) => idx !== i))}>✕</Button>
                )}
              </div>
            ))}
          </div>
        )}
        <Field label="Poznámka">
          <Input value={poznamka} onChange={e => setPoznamka(e.target.value)} placeholder="např. na zakázku Novák, montáž v pondělí" />
        </Field>
      </div>
    </Dialog>
  )
}
