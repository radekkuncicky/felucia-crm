'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Field'
import { cn } from '@/lib/cn'
import { odpovidaHledani } from '@/lib/hledani'
import { fmtKm, textTerminu } from '@/lib/vozovyParkTerminy'
import { VozidloForm } from '../sklad/VozidlaTab'
import type { Uzivatel } from '../sklad/vybavaShared'
import { STAV_CLS, type ParkVozidlo } from './typy'

type Radek = ParkVozidlo & { zavady: number }
type Filtr = 'vse' | 'pozor'

export default function VozovyParkClient({ vozidla, uzivatele, canEdit }: { vozidla: Radek[]; uzivatele: Uzivatel[]; canEdit: boolean }) {
  const router = useRouter()
  const [hledat, setHledat] = useState('')
  const [filtr, setFiltr] = useState<Filtr>('vse')
  const [vyrazena, setVyrazena] = useState(false)
  const [nove, setNove] = useState(false)

  const pozor = vozidla.filter(v => v.aktivni && (v.souhrn === 'PROSLE' || v.souhrn === 'BRZY' || v.zavady > 0))
  const list = useMemo(() => {
    const poradi = { PROSLE: 0, BRZY: 1, OK: 2 } as const
    return vozidla
      .filter(v => (vyrazena || v.aktivni) && (filtr === 'vse' || pozor.includes(v)) && (!hledat || odpovidaHledani(hledat, v.nazev, v.spz, v.ridic?.jmeno, v.vin)))
      .sort((a, b) => Number(b.aktivni) - Number(a.aktivni) || (a.souhrn ? poradi[a.souhrn] : 3) - (b.souhrn ? poradi[b.souhrn] : 3) || a.nazev.localeCompare(b.nazev, 'cs'))
  }, [vozidla, vyrazena, filtr, hledat, pozor])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-line p-0.5 bg-surface" role="tablist">
            {([['vse', `Všechna (${vozidla.filter(v => v.aktivni).length})`], ['pozor', `Vyžaduje pozornost (${pozor.length})`]] as const).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={filtr === k} onClick={() => setFiltr(k)}
                className={cn('px-3 py-1.5 text-sm rounded-md transition-colors', filtr === k ? 'bg-primary text-white' : 'text-muted hover:text-fg')}>
                {label}
              </button>
            ))}
          </div>
          {vozidla.length > 6 && <Input value={hledat} onChange={e => setHledat(e.target.value)} placeholder="Hledat auto, SPZ, řidiče…" className="w-56" />}
        </div>
        <div className="flex items-center gap-3">
          {vozidla.some(v => !v.aktivni) && (
            <label className="inline-flex items-center gap-2 text-sm text-muted cursor-pointer">
              <input type="checkbox" checked={vyrazena} onChange={e => setVyrazena(e.target.checked)} /> Vyřazená
            </label>
          )}
          {canEdit && <Button onClick={() => setNove(true)}>+ Nové vozidlo</Button>}
        </div>
      </div>

      {vozidla.length === 0 ? (
        <div className="bg-surface border border-line rounded-xl p-10 text-center">
          <p className="text-fg font-medium">Zatím žádná vozidla</p>
          <p className="text-sm text-muted mt-1">Přidejte firemní auta, vyplňte jim STK, pojištění a servis — Felucia pohlídá termíny za vás.</p>
        </div>
      ) : list.length === 0 ? (
        <p className="text-sm text-muted py-8 text-center">{filtr === 'pozor' ? 'Všechno v pořádku — žádné blížící se termíny ani závady.' : 'Nic nenalezeno.'}</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {list.map(v => {
            const hlidat = v.terminy.filter(t => t.stav !== 'OK').slice(0, 3)
            const dalsi = v.terminy.find(t => t.stav === 'OK')
            return (
              <Link key={v.id} href={`/vozidla/${v.id}`}
                className={cn('block bg-surface border border-line rounded-xl p-4 hover:border-primary transition-colors', !v.aktivni && 'opacity-60')}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-fg truncate">{v.nazev}</p>
                    <p className="text-sm text-muted tracking-wide">{v.spz ?? 'bez SPZ'}{v.stavKm != null && ` · ${fmtKm(v.stavKm)}`}</p>
                  </div>
                  {v.zavady > 0 && (
                    <span className="shrink-0 text-xs px-2 py-0.5 rounded-full border bg-red-50 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-300 dark:border-red-800">
                      {v.zavady}× závada
                    </span>
                  )}
                </div>
                <p className="text-sm text-muted mt-1">{v.ridic ? `Řidič: ${v.ridic.jmeno}` : 'Bez řidiče'}{!v.aktivni && ' · vyřazeno'}</p>
                <div className="mt-3 space-y-1.5">
                  {v.terminy.length === 0 ? (
                    <p className="text-sm text-muted italic">Termíny nevyplněné</p>
                  ) : (
                    <>
                      {hlidat.map(t => (
                        <p key={t.key} className={cn('text-sm px-2 py-1 rounded-md border', STAV_CLS[t.stav])}>
                          <span className="font-medium">{t.label}</span> — {textTerminu(t)}
                        </p>
                      ))}
                      {!hlidat.length && dalsi && <p className="text-sm text-muted">Nejbližší: <span className="text-fg">{dalsi.label}</span> {textTerminu(dalsi)}</p>}
                    </>
                  )}
                </div>
              </Link>
            )
          })}
        </div>
      )}

      {nove && <VozidloForm vozidlo={null} uzivatele={uzivatele} onClose={() => setNove(false)} onSaved={() => router.refresh()} />}
    </div>
  )
}
