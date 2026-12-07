'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { Field, Input, Select } from '@/components/ui/Field'
import { odpovidaHledani } from '@/lib/hledani'
import { cn } from '@/lib/cn'
import { confirmDialog } from '@/components/ui/confirm'
import {
  api, fmtQty, fmtDatum, fmtDatumCas, MaterialDialog, PREVODKA_STAV, PREVODKA_TYP,
  type PrevodkaWeb, type Uzivatel,
} from './vybavaShared'

type Vozidlo = { id: string; nazev: string; spz: string | null; aktivni: boolean; poznamka: string | null; ridic: Uzivatel | null; popis: string; cekajici?: number }
type Zasoba = { productId: string; kod: string | null; nazev: string; jednotka: string; mnozstvi: number }
type Pohyb = { id: string; typ: string; popis: string; nazev: string; mnozstvi: number; jednotka: string; doklad: string | null; zakazka: { id: string; cislo: string; nazev: string } | null; duvod: string | null; kdo: string; vytvoreno: string }
type Inventura = {
  id: string; stav: 'ODESLANA' | 'SCHVALENA' | 'VRACENA'; poznamka: string | null; vytvoreno: string; provedl: string; schvalil: string | null
  polozky: { id: string; nazev: string; jednotka: string; ocekavano: number; skutecnost: number; rozdil: number; duvod: string | null; poznamka: string | null }[]
}
type Karta = { vozidlo: Vozidlo; zasoba: Zasoba[]; pohyby: Pohyb[]; prevodky: PrevodkaWeb[]; inventury: Inventura[] }

export function VozidloForm({ vozidlo, uzivatele, onClose, onSaved }: { vozidlo: Vozidlo | null; uzivatele: Uzivatel[]; onClose: () => void; onSaved: () => void }) {
  const [nazev, setNazev] = useState(vozidlo?.nazev ?? '')
  const [spz, setSpz] = useState(vozidlo?.spz ?? '')
  const [ridicId, setRidicId] = useState(vozidlo?.ridic?.id ?? '')
  const [poznamka, setPoznamka] = useState(vozidlo?.poznamka ?? '')
  const [loading, setLoading] = useState(false)
  async function save() {
    setLoading(true)
    const body = { nazev, spz, ridicId: ridicId || null, poznamka }
    const res = vozidlo ? await api(`/api/vozidla/${vozidlo.id}`, 'PATCH', body) : await api('/api/vozidla', 'POST', body)
    setLoading(false)
    if (res) {
      toast.success(vozidlo ? 'Vozidlo uloženo' : 'Vozidlo přidáno')
      onSaved()
      onClose()
    }
  }
  return (
    <Dialog open onClose={onClose} title={vozidlo ? 'Upravit vozidlo' : 'Nové vozidlo'} layer="top"
      footer={<><Button variant="secondary" onClick={onClose}>Zrušit</Button><Button onClick={save} loading={loading} disabled={!nazev.trim()}>Uložit</Button></>}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Název" required><Input value={nazev} onChange={e => setNazev(e.target.value)} placeholder="Ford Transit" /></Field>
        <Field label="SPZ"><Input value={spz} onChange={e => setSpz(e.target.value)} placeholder="1T1 2345" /></Field>
        <Field label="Řidič" hint="Komu se v appce ukáže sklad tohohle auta" className="sm:col-span-2">
          <Select value={ridicId} onChange={e => setRidicId(e.target.value)}>
            <option value="">— nikdo —</option>
            {uzivatele.map(u => <option key={u.id} value={u.id}>{u.jmeno}</option>)}
          </Select>
        </Field>
        <Field label="Poznámka" className="sm:col-span-2"><Input value={poznamka} onChange={e => setPoznamka(e.target.value)} /></Field>
      </div>
    </Dialog>
  )
}

function KartaAuta({ id, canEdit, uzivatele, onClose, onChanged }: { id: string; canEdit: boolean; uzivatele: Uzivatel[]; onClose: () => void; onChanged: () => void }) {
  const [karta, setKarta] = useState<Karta | null>(null)
  const [hledat, setHledat] = useState('')
  const [akce, setAkce] = useState<null | 'nalozit' | 'vylozit' | 'upravit'>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const k = await api<Karta>(`/api/vozidla/${id}`)
    if (k) setKarta(k)
  }, [id])
  useEffect(() => { load() }, [load])

  const refresh = () => { load(); onChanged() }

  async function inventura(invId: string, schvalit: boolean) {
    setBusy(true)
    const ok = await api(`/api/inventury/${invId}`, 'POST', { schvalit })
    setBusy(false)
    if (ok) { toast.success(schvalit ? 'Inventura schválena, stav auta srovnán' : 'Inventura vrácena technikovi'); refresh() }
  }

  async function vyradit() {
    if (!karta || !(await confirmDialog(`Vyřadit ${karta.vozidlo.popis}? Historie zůstane zachovaná.`))) return
    const r = await api<{ vyrazeno?: boolean }>(`/api/vozidla/${id}`, 'DELETE')
    if (r) { toast.success(r.vyrazeno ? 'Vozidlo vyřazeno' : 'Vozidlo smazáno'); onChanged(); onClose() }
  }

  const v = karta?.vozidlo
  const otevrena = karta?.inventury.find(i => i.stav === 'ODESLANA')
  const zasoba = karta?.zasoba.filter(z => !hledat || odpovidaHledani(hledat, z.kod, z.nazev)) ?? []

  return (
    <>
      <Dialog open onClose={onClose} size="2xl" title={v ? <span>{v.nazev}{v.spz && <span className="ml-2 text-sm font-normal text-muted">{v.spz}</span>}</span> : 'Načítám…'}>
        {!karta ? (
          <p className="py-10 text-center text-muted text-sm">Načítám kartu auta…</p>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2 justify-between">
              <p className="text-sm text-muted">Řidič: <span className="text-fg font-medium">{v!.ridic?.jmeno ?? 'nepřiřazen'}</span>{!v!.aktivni && <span className="ml-2 text-red-600">vyřazeno</span>}</p>
              {canEdit && v!.aktivni && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setAkce('nalozit')}>Naložit do auta</Button>
                  <Button size="sm" variant="secondary" onClick={() => setAkce('vylozit')} disabled={!karta.zasoba.length}>Vyložit na sklad</Button>
                  <Button size="sm" variant="ghost" onClick={() => setAkce('upravit')}>Upravit</Button>
                  <Button size="sm" variant="ghost" onClick={vyradit}>Vyřadit</Button>
                </div>
              )}
            </div>

            {otevrena && (
              <section className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-700 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold text-fg">Inventura ke schválení — {otevrena.provedl}, {fmtDatumCas(otevrena.vytvoreno)}</h3>
                  {canEdit && (
                    <div className="flex gap-2">
                      <Button size="sm" variant="secondary" disabled={busy} onClick={() => inventura(otevrena.id, false)}>Vrátit</Button>
                      <Button size="sm" disabled={busy} onClick={() => inventura(otevrena.id, true)}>Schválit a srovnat stav</Button>
                    </div>
                  )}
                </div>
                {otevrena.polozky.filter(p => p.rozdil !== 0).length === 0 ? (
                  <p className="text-sm text-muted">Bez rozdílů — vše sedí.</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead><tr className="text-xs text-muted text-left"><th className="py-1">Položka</th><th className="text-right">Očekáváno</th><th className="text-right">Spočítáno</th><th className="text-right">Rozdíl</th><th className="pl-3">Důvod</th></tr></thead>
                    <tbody>
                      {otevrena.polozky.filter(p => p.rozdil !== 0).map(p => (
                        <tr key={p.id} className="border-t border-amber-200 dark:border-amber-800">
                          <td className="py-1 text-fg">{p.nazev}</td>
                          <td className="text-right">{fmtQty(p.ocekavano)}</td>
                          <td className="text-right">{fmtQty(p.skutecnost)}</td>
                          <td className={cn('text-right font-medium', p.rozdil < 0 ? 'text-red-600' : 'text-green-700')}>{p.rozdil > 0 ? '+' : ''}{fmtQty(p.rozdil)} {p.jednotka}</td>
                          <td className="pl-3 text-muted">{p.duvod}{p.poznamka && ` — ${p.poznamka}`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            )}

            <section>
              <div className="flex items-center justify-between gap-3 mb-2">
                <h3 className="font-semibold text-fg">Zásoba v autě <span className="text-muted font-normal">({karta.zasoba.length})</span></h3>
                {karta.zasoba.length > 8 && <Input value={hledat} onChange={e => setHledat(e.target.value)} placeholder="Hledat…" className="max-w-xs" />}
              </div>
              {karta.zasoba.length === 0 ? (
                <p className="text-sm text-muted py-4">Auto je prázdné. Naložte materiál převodkou z hlavního skladu.</p>
              ) : (
                <div className="border border-line rounded-lg divide-y divide-line">
                  {zasoba.map(z => (
                    <div key={z.productId} className="flex items-center justify-between px-3 py-2 text-sm">
                      <span className="text-fg">{z.kod && <span className="text-muted mr-2">{z.kod}</span>}{z.nazev}</span>
                      <span className={cn('font-medium tabular-nums', z.mnozstvi < 0 ? 'text-red-600' : 'text-fg')}>{fmtQty(z.mnozstvi)} {z.jednotka}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section>
              <h3 className="font-semibold text-fg mb-2">Pohyby</h3>
              {karta.pohyby.length === 0 ? <p className="text-sm text-muted">Zatím žádné pohyby.</p> : (
                <ul className="space-y-1.5">
                  {karta.pohyby.map(p => (
                    <li key={p.id} className="flex items-start gap-3 text-sm">
                      <span className={cn('w-20 shrink-0 text-right font-medium tabular-nums', p.mnozstvi < 0 ? 'text-orange-600 dark:text-orange-400' : 'text-green-700 dark:text-green-400')}>{p.mnozstvi > 0 ? '+' : ''}{fmtQty(p.mnozstvi)} {p.jednotka}</span>
                      <span className="flex-1 min-w-0">
                        <span className="text-fg">{p.nazev}</span>
                        <span className="block text-xs text-muted">
                          {p.popis}{p.doklad && ` · ${p.doklad}`}{p.zakazka && ` · ${p.zakazka.cislo} ${p.zakazka.nazev}`}{p.typ === 'KOREKCE' && p.duvod && ` · ${p.duvod.replace(/^Inventura auta — /, '')}`} · {p.kdo} · {fmtDatumCas(p.vytvoreno)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {karta.prevodky.length > 0 && (
              <section>
                <h3 className="font-semibold text-fg mb-2">Převodky</h3>
                <ul className="divide-y divide-line border border-line rounded-lg">
                  {karta.prevodky.map(p => (
                    <li key={p.id} className="px-3 py-2 text-sm flex flex-wrap items-center gap-2">
                      <span className="font-medium text-fg">{p.cislo}</span>
                      <span className="text-muted">{PREVODKA_TYP[p.typ]} · {p.polozky.length} pol. · {p.vytvoril.jmeno} · {fmtDatum(p.vytvoreno)}</span>
                      <span className={cn('ml-auto text-xs px-2 py-0.5 rounded-full', PREVODKA_STAV[p.stav].cls)}>{PREVODKA_STAV[p.stav].label}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {karta.inventury.filter(i => i.stav !== 'ODESLANA').length > 0 && (
              <section>
                <h3 className="font-semibold text-fg mb-2">Historie inventur</h3>
                <ul className="text-sm space-y-1">
                  {karta.inventury.filter(i => i.stav !== 'ODESLANA').map(i => (
                    <li key={i.id} className="text-muted">
                      {fmtDatum(i.vytvoreno)} · {i.provedl} · {i.stav === 'SCHVALENA' ? `schválil ${i.schvalil ?? ''}` : 'vrácena'} · rozdílů {i.polozky.filter(p => p.rozdil !== 0).length}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </Dialog>

      {akce === 'upravit' && v && <VozidloForm vozidlo={v} uzivatele={uzivatele} onClose={() => setAkce(null)} onSaved={refresh} />}
      {akce === 'nalozit' && v && (
        <MaterialDialog
          title={`Naložit do auta ${v.popis}`}
          popis="Převodka z hlavního skladu — materiál se hned odepíše z hlavního skladu a přibude v autě."
          zdroj="katalog"
          potvrdit="Naložit"
          onClose={() => setAkce(null)}
          onSubmit={async (polozky, poznamka) => {
            const r = await api<{ prevodka: PrevodkaWeb }>('/api/prevodky', 'POST', { smer: 'NALOZIT', vozidloId: v.id, polozky, poznamka })
            if (r) { toast.success(`Naloženo — převodka ${r.prevodka.cislo}`); refresh() }
            return !!r
          }}
        />
      )}
      {akce === 'vylozit' && v && karta && (
        <MaterialDialog
          title={`Vyložit z auta ${v.popis}`}
          popis="Materiál se vrátí z auta do hlavního skladu."
          zdroj={karta.zasoba.filter(z => z.mnozstvi > 0)}
          potvrdit="Vyložit na sklad"
          onClose={() => setAkce(null)}
          onSubmit={async (polozky, poznamka) => {
            const r = await api<{ prevodka: PrevodkaWeb }>('/api/prevodky', 'POST', { smer: 'VYLOZIT', vozidloId: v.id, polozky, poznamka })
            if (r) { toast.success(`Vyloženo — převodka ${r.prevodka.cislo}`); refresh() }
            return !!r
          }}
        />
      )}
    </>
  )
}

export default function VozidlaTab({ canEdit, uzivatele, search, initialId }: { canEdit: boolean; uzivatele: Uzivatel[]; search: string; initialId: string | null }) {
  const [vozidla, setVozidla] = useState<Vozidlo[] | null>(null)
  const [detail, setDetail] = useState<string | null>(initialId)
  const [nove, setNove] = useState(false)
  const [vyrazena, setVyrazena] = useState(false)

  const load = useCallback(async () => {
    const r = await api<{ vozidla: Vozidlo[] }>('/api/vozidla')
    if (r) setVozidla(r.vozidla)
  }, [])
  useEffect(() => { load() }, [load])

  const list = (vozidla ?? []).filter(v => (vyrazena || v.aktivni) && (!search || odpovidaHledani(search, v.nazev, v.spz, v.ridic?.jmeno)))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted max-w-2xl">Každé auto je samostatný sklad. Řidič vidí jeho zásobu v appce Felucia Tech, žádá o doplnění a materiál použitý na zakázce se odepíše z auta přes předávací protokol.</p>
        <div className="flex items-center gap-3">
          {vozidla?.some(v => !v.aktivni) && (
            <label className="inline-flex items-center gap-2 text-sm text-muted cursor-pointer">
              <input type="checkbox" checked={vyrazena} onChange={e => setVyrazena(e.target.checked)} /> Vyřazená
            </label>
          )}
          {canEdit && <Button onClick={() => setNove(true)}>+ Nové vozidlo</Button>}
        </div>
      </div>

      {vozidla === null ? (
        <p className="text-sm text-muted py-8 text-center">Načítám…</p>
      ) : list.length === 0 ? (
        <div className="bg-surface border border-line rounded-xl p-10 text-center">
          <p className="text-fg font-medium">Zatím žádná vozidla</p>
          <p className="text-sm text-muted mt-1">Přidejte auta techniků a přiřaďte jim řidiče — pak jim jde nakládat materiál a vidí ho v appce.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {list.map(v => (
            <button key={v.id} type="button" onClick={() => setDetail(v.id)}
              className={cn('text-left bg-surface border border-line rounded-xl p-4 hover:border-primary transition-colors', !v.aktivni && 'opacity-60')}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-fg">{v.nazev}</p>
                  {v.spz && <p className="text-sm text-muted tracking-wide">{v.spz}</p>}
                </div>
                {!!v.cekajici && <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">{v.cekajici} čeká</span>}
              </div>
              <p className="text-sm text-muted mt-3">{v.ridic ? `Řidič: ${v.ridic.jmeno}` : 'Bez řidiče'}</p>
            </button>
          ))}
        </div>
      )}

      {nove && <VozidloForm vozidlo={null} uzivatele={uzivatele} onClose={() => setNove(false)} onSaved={load} />}
      {detail && <KartaAuta id={detail} canEdit={canEdit} uzivatele={uzivatele} onClose={() => setDetail(null)} onChanged={load} />}
    </div>
  )
}
