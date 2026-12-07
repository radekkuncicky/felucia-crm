'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Field, Input } from '@/components/ui/Field'
import { odpovidaHledani } from '@/lib/hledani'
import { cn } from '@/lib/cn'
import { api, fmtQty, fmtDatumCas, PREVODKA_STAV, PREVODKA_TYP, type PrevodkaWeb } from './vybavaShared'

function PrevodkaKarta({ p, canEdit, onDone }: { p: PrevodkaWeb; canEdit: boolean; onDone: () => void }) {
  const [mnozstvi, setMnozstvi] = useState<Record<string, string>>(() => Object.fromEntries(p.polozky.map(x => [x.id, String(x.mnozstvi)])))
  const [busy, setBusy] = useState(false)
  const [zamitnout, setZamitnout] = useState(false)
  const [duvod, setDuvod] = useState('')
  const ceka = p.stav === 'ZADOST' || p.stav === 'ODESLANO'

  async function vyridit(akce: 'VYDAT' | 'PRIJMOUT' | 'ZAMITNOUT') {
    setBusy(true)
    const body: Record<string, unknown> = { akce }
    if (akce === 'VYDAT') body.polozky = p.polozky.map(x => ({ id: x.id, mnozstvi: Number(mnozstvi[x.id] || 0) }))
    if (akce === 'ZAMITNOUT') body.duvod = duvod
    const r = await api(`/api/prevodky/${p.id}`, 'POST', body)
    setBusy(false)
    if (r) {
      toast.success(akce === 'VYDAT' ? `${p.cislo} vydána — materiál je v autě` : akce === 'PRIJMOUT' ? `${p.cislo} přijata na sklad` : `${p.cislo} zamítnuta`)
      setZamitnout(false)
      onDone()
    }
  }

  return (
    <div className="bg-surface border border-line rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold text-fg">{PREVODKA_TYP[p.typ]} <span className="text-muted font-normal">· {p.cislo}</span></p>
          <p className="text-sm text-muted">{p.zdroj} → {p.cil} · {p.vytvoril.jmeno} · {fmtDatumCas(p.vytvoreno)}</p>
        </div>
        <span className={cn('text-xs px-2 py-0.5 rounded-full', PREVODKA_STAV[p.stav].cls)}>{PREVODKA_STAV[p.stav].label}</span>
      </div>
      {p.poznamka && <p className="text-sm text-fg bg-surface-2 rounded-lg px-3 py-2">„{p.poznamka}“</p>}
      <div className="divide-y divide-line border border-line rounded-lg">
        {p.polozky.map(x => (
          <div key={x.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <span className="text-fg">{x.nazev}</span>
            {canEdit && p.stav === 'ZADOST' ? (
              <span className="flex items-center gap-1 w-32">
                <Input kind="cislo" aria-label={`Vydat ${x.nazev}`} value={mnozstvi[x.id]} className="text-right"
                  onChange={e => setMnozstvi(m => ({ ...m, [x.id]: e.target.value.replace(',', '.') }))} />
                <span className="text-xs text-muted w-8">{x.jednotka}</span>
              </span>
            ) : (
              <span className="font-medium tabular-nums">{fmtQty(x.mnozstvi)} {x.jednotka}</span>
            )}
          </div>
        ))}
      </div>
      {p.stav === 'ZAMITNUTO' && p.duvodZamitnuti && <p className="text-sm text-muted">Důvod: {p.duvodZamitnuti}</p>}
      {!ceka && p.vyridil && <p className="text-xs text-muted">Vyřídil {p.vyridil.jmeno}{p.vyrizeno && `, ${fmtDatumCas(p.vyrizeno)}`}</p>}
      {canEdit && ceka && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setZamitnout(true)}>Zamítnout</Button>
          {p.stav === 'ZADOST'
            ? <Button size="sm" loading={busy} onClick={() => vyridit('VYDAT')}>Vydat do auta</Button>
            : <Button size="sm" loading={busy} onClick={() => vyridit('PRIJMOUT')}>Přijmout na sklad</Button>}
        </div>
      )}
      <Dialog open={zamitnout} onClose={() => setZamitnout(false)} title={`Zamítnout ${p.cislo}`} size="sm"
        footer={<><Button variant="secondary" onClick={() => setZamitnout(false)}>Zpět</Button><Button variant="danger" loading={busy} onClick={() => vyridit('ZAMITNOUT')}>Zamítnout</Button></>}>
        <Field label="Důvod (uvidí technik)"><Input value={duvod} onChange={e => setDuvod(e.target.value)} placeholder="např. není skladem, vezmi si na velkoobchodě" /></Field>
      </Dialog>
    </div>
  )
}

export default function PrevodkyTab({ canEdit, search, onCount }: { canEdit: boolean; search: string; onCount?: (n: number) => void }) {
  const [vse, setVse] = useState(false)
  const [prevodky, setPrevodky] = useState<PrevodkaWeb[] | null>(null)

  const load = useCallback(async () => {
    const r = await api<{ prevodky: PrevodkaWeb[] }>(`/api/prevodky?stav=${vse ? 'vse' : 'cekajici'}`)
    if (r) {
      setPrevodky(r.prevodky)
      if (!vse) onCount?.(r.prevodky.length)
    }
  }, [vse, onCount])
  useEffect(() => { load() }, [load])

  const list = (prevodky ?? []).filter(p => !search || odpovidaHledani(search, p.cislo, p.zdroj, p.cil, p.vytvoril.jmeno, ...p.polozky.map(x => x.nazev)))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Žádosti techniků o doplnění auta a vrácený materiál. Naložení do konkrétního auta uděláte v záložce Vozidla.</p>
        <label className="inline-flex items-center gap-2 text-sm text-muted cursor-pointer">
          <input type="checkbox" checked={vse} onChange={e => setVse(e.target.checked)} /> Včetně vyřízených
        </label>
      </div>
      {prevodky === null ? (
        <p className="text-sm text-muted py-8 text-center">Načítám…</p>
      ) : list.length === 0 ? (
        <div className="bg-surface border border-line rounded-xl p-10 text-center">
          <p className="text-fg font-medium">{vse ? 'Žádné převodky' : 'Nic nečeká'}</p>
          <p className="text-sm text-muted mt-1">Když technik v appce požádá o materiál nebo ho vrátí, objeví se tady.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {list.map(p => <PrevodkaKarta key={p.id} p={p} canEdit={canEdit} onDone={load} />)}
        </div>
      )}
    </div>
  )
}
