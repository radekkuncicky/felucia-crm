'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { PageHeader } from '@/components/ui/PageHeader'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Field, Input, Textarea } from '@/components/ui/Field'
import { cn } from '@/lib/cn'
import { fmtKm, textTerminu, TERMINY } from '@/lib/vozovyParkTerminy'
import { VozidloForm } from '../../sklad/VozidlaTab'
import { api, fmtDatum, fmtDatumCas, type Uzivatel } from '../../sklad/vybavaShared'
import { STAV_CLS, type ParkVozidlo, type Zavada } from '../typy'

type KmZaznam = { id: string; km: number; kdo: string | null; vytvoreno: string }

function TerminyForm({ v, onClose, onSaved }: { v: ParkVozidlo; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    stkDo: v.stkDo ?? '', pojisteniDo: v.pojisteniDo ?? '', havarijniDo: v.havarijniDo ?? '',
    dalnicniZnamkaDo: v.dalnicniZnamkaDo ?? '', servisDo: v.servisDo ?? '',
    servisKm: v.servisKm?.toString() ?? '', vin: v.vin ?? '', rokVyroby: v.rokVyroby?.toString() ?? '',
  })
  const [loading, setLoading] = useState(false)
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm(f => ({ ...f, [k]: e.target.value }))
  async function save() {
    setLoading(true)
    const r = await api(`/api/vozidla/${v.id}/park`, 'PATCH', form)
    setLoading(false)
    if (r) { toast.success('Termíny uloženy'); onSaved(); onClose() }
  }
  return (
    <Dialog open onClose={onClose} title="Údaje a termíny" size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>Zrušit</Button><Button onClick={save} loading={loading}>Uložit</Button></>}>
      <div className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {TERMINY.filter(t => t.key !== 'servisDo').map(t => (
            <Field key={t.key} label={`${t.label} platí do`}>
              <Input type="date" value={form[t.key]} onChange={set(t.key)} />
            </Field>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Příští servis — datum" hint="Co nastane dřív, datum nebo km">
            <Input type="date" value={form.servisDo} onChange={set('servisDo')} />
          </Field>
          <Field label="Příští servis — při km" hint={v.stavKm != null ? `Teď ${fmtKm(v.stavKm)}` : undefined}>
            <Input kind="cislo" value={form.servisKm} onChange={set('servisKm')} placeholder="např. 150000" />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="VIN"><Input value={form.vin} onChange={set('vin')} maxLength={17} className="uppercase" /></Field>
          <Field label="Rok výroby"><Input kind="cislo" value={form.rokVyroby} onChange={set('rokVyroby')} /></Field>
        </div>
      </div>
    </Dialog>
  )
}

function KmForm({ v, onClose, onSaved }: { v: ParkVozidlo; onClose: () => void; onSaved: () => void }) {
  const [km, setKm] = useState('')
  const [loading, setLoading] = useState(false)
  async function save() {
    setLoading(true)
    const r = await api(`/api/vozidla/${v.id}/km`, 'POST', { km: km.replace(/\s/g, '') })
    setLoading(false)
    if (r) { toast.success('Stav km zapsán'); onSaved(); onClose() }
  }
  return (
    <Dialog open onClose={onClose} title="Zapsat stav km"
      footer={<><Button variant="secondary" onClick={onClose}>Zrušit</Button><Button onClick={save} loading={loading} disabled={!km.trim()}>Zapsat</Button></>}>
      <Field label="Stav tachometru" required hint={v.stavKm != null ? `Poslední zápis ${fmtKm(v.stavKm)}${v.stavKmDatum ? `, ${fmtDatum(v.stavKmDatum)}` : ''}` : 'Zatím bez zápisu'}>
        <Input kind="cislo" value={km} onChange={e => setKm(e.target.value)} autoFocus />
      </Field>
    </Dialog>
  )
}

function VyresitForm({ z, onClose, onSaved }: { z: Zavada; onClose: () => void; onSaved: () => void }) {
  const [reseni, setReseni] = useState('')
  const [loading, setLoading] = useState(false)
  async function save() {
    setLoading(true)
    const r = await api(`/api/vozidla/zavady/${z.id}`, 'PATCH', { vyresit: true, reseni })
    setLoading(false)
    if (r) { toast.success('Závada vyřešena'); onSaved(); onClose() }
  }
  return (
    <Dialog open onClose={onClose} title="Vyřešit závadu"
      footer={<><Button variant="secondary" onClick={onClose}>Zrušit</Button><Button onClick={save} loading={loading}>Vyřešeno</Button></>}>
      <p className="text-sm text-fg mb-3">{z.popis}</p>
      <Field label="Jak se vyřešilo" hint="Nepovinné — třeba „vyměněna žárovka, servis Auto Novák“">
        <Textarea value={reseni} onChange={e => setReseni(e.target.value)} rows={3} />
      </Field>
    </Dialog>
  )
}

export default function KartaVozidla({ vozidlo: v, km, zavady, uzivatele, canEdit }: {
  vozidlo: ParkVozidlo; km: KmZaznam[]; zavady: Zavada[]; uzivatele: Uzivatel[]; canEdit: boolean
}) {
  const router = useRouter()
  const [akce, setAkce] = useState<null | 'terminy' | 'km' | 'upravit'>(null)
  const [vyresit, setVyresit] = useState<Zavada | null>(null)
  const refresh = () => router.refresh()

  const otevrene = zavady.filter(z => z.stav === 'OTEVRENA')
  const vyresene = zavady.filter(z => z.stav === 'VYRESENA')
  const vyplnene = new Set(v.terminy.map(t => t.key))
  const chybi = TERMINY.filter(t => !vyplnene.has(t.key) && t.key !== 'servisDo')

  async function znovuOtevrit(z: Zavada) {
    if (await api(`/api/vozidla/zavady/${z.id}`, 'PATCH', { vyresit: false })) { toast.success('Závada znovu otevřena'); refresh() }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: '/vozidla', label: 'Vozidla' }}
        title={<>{v.nazev}{v.spz && <span className="ml-3 text-base font-medium text-muted tracking-wide">{v.spz}</span>}</>}
        description={<>
          {v.ridic ? `Řidič: ${v.ridic.jmeno}` : 'Bez řidiče'}
          {v.stavKm != null && ` · ${fmtKm(v.stavKm)}${v.stavKmDatum ? ` (${fmtDatum(v.stavKmDatum)})` : ''}`}
          {!v.aktivni && <span className="ml-2 text-red-600">vyřazeno</span>}
        </>}
        actions={<>
          <ButtonLink href={`/sklad?tab=vozidla&vozidlo=${v.id}`} variant="ghost" size="sm">Sklad v autě</ButtonLink>
          {canEdit && <>
            <Button size="sm" variant="secondary" onClick={() => setAkce('upravit')}>Upravit</Button>
            <Button size="sm" variant="secondary" onClick={() => setAkce('km')}>Zapsat km</Button>
            <Button size="sm" onClick={() => setAkce('terminy')}>Termíny</Button>
          </>}
        </>}
      />

      <section className="space-y-3">
        <h2 className="font-semibold text-fg">Termíny</h2>
        {v.terminy.length === 0 ? (
          <div className="bg-surface border border-line rounded-xl p-6 text-center">
            <p className="text-fg font-medium">Zatím bez termínů</p>
            <p className="text-sm text-muted mt-1">Vyplňte STK, pojištění, dálniční známku a servis — upozornění pak chodí samo.</p>
            {canEdit && <Button className="mt-3" onClick={() => setAkce('terminy')}>Vyplnit termíny</Button>}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {v.terminy.map(t => (
              <div key={t.key} className={cn('rounded-xl border p-4', STAV_CLS[t.stav])}>
                <p className="text-xs uppercase tracking-wide opacity-80">{t.label}</p>
                <p className="font-semibold mt-1">{textTerminu(t)}</p>
              </div>
            ))}
          </div>
        )}
        {v.terminy.length > 0 && chybi.length > 0 && (
          <p className="text-sm text-muted">Nevyplněno: {chybi.map(t => t.label).join(', ')}</p>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold text-fg">Závady {otevrene.length > 0 && <span className="text-red-600 font-normal">({otevrene.length} otevřené)</span>}</h2>
        {zavady.length === 0 ? (
          <p className="text-sm text-muted">Žádné nahlášené závady. Řidič je hlásí z appky Felucia Tech (Výbava → Auto).</p>
        ) : (
          <ul className="bg-surface border border-line rounded-xl divide-y divide-line">
            {[...otevrene, ...vyresene].map(z => (
              <li key={z.id} className={cn('p-4 flex gap-4', z.stav === 'VYRESENA' && 'opacity-70')}>
                {z.fotoUrl && (
                  <a href={z.fotoUrl} target="_blank" rel="noreferrer" className="shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={z.fotoUrl} alt="Foto závady" className="w-20 h-20 object-cover rounded-lg border border-line" />
                  </a>
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-fg">{z.popis}</p>
                  <p className="text-xs text-muted mt-1">
                    {z.nahlasil ?? 'neznámý'} · {fmtDatumCas(z.vytvoreno)}{z.km != null && ` · ${fmtKm(z.km)}`}
                  </p>
                  {z.stav === 'VYRESENA' && (
                    <p className="text-xs text-green-700 dark:text-green-400 mt-1">
                      Vyřešil {z.vyresil ?? '—'}{z.vyreseno && `, ${fmtDatum(z.vyreseno)}`}{z.reseni && ` — ${z.reseni}`}
                    </p>
                  )}
                </div>
                {canEdit && (
                  <div className="shrink-0">
                    {z.stav === 'OTEVRENA'
                      ? <Button size="sm" onClick={() => setVyresit(z)}>Vyřešit</Button>
                      : <Button size="sm" variant="ghost" onClick={() => znovuOtevrit(z)}>Znovu otevřít</Button>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="space-y-3">
          <h2 className="font-semibold text-fg">Údaje</h2>
          <dl className="bg-surface border border-line rounded-xl p-4 grid grid-cols-[auto,1fr] gap-x-6 gap-y-2 text-sm">
            <dt className="text-muted">SPZ</dt><dd className="text-fg">{v.spz ?? '—'}</dd>
            <dt className="text-muted">VIN</dt><dd className="text-fg break-all">{v.vin ?? '—'}</dd>
            <dt className="text-muted">Rok výroby</dt><dd className="text-fg">{v.rokVyroby ?? '—'}</dd>
            <dt className="text-muted">Řidič</dt><dd className="text-fg">{v.ridic?.jmeno ?? '—'}</dd>
            {v.poznamka && <><dt className="text-muted">Poznámka</dt><dd className="text-fg">{v.poznamka}</dd></>}
          </dl>
        </section>
        <section className="space-y-3">
          <h2 className="font-semibold text-fg">Stav km</h2>
          {km.length === 0 ? (
            <p className="text-sm text-muted">Zatím žádný zápis. Řidič zadává km v appce, nebo je zapište tady.</p>
          ) : (
            <ul className="bg-surface border border-line rounded-xl divide-y divide-line text-sm">
              {km.map(k => (
                <li key={k.id} className="px-4 py-2 flex justify-between gap-3">
                  <span className="font-medium tabular-nums text-fg">{fmtKm(k.km)}</span>
                  <span className="text-muted">{k.kdo ?? '—'} · {fmtDatumCas(k.vytvoreno)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {akce === 'terminy' && <TerminyForm v={v} onClose={() => setAkce(null)} onSaved={refresh} />}
      {akce === 'km' && <KmForm v={v} onClose={() => setAkce(null)} onSaved={refresh} />}
      {akce === 'upravit' && (
        <VozidloForm
          vozidlo={{ ...v, popis: v.spz ? `${v.nazev} (${v.spz})` : v.nazev }}
          uzivatele={uzivatele}
          onClose={() => setAkce(null)}
          onSaved={refresh}
        />
      )}
      {vyresit && <VyresitForm z={vyresit} onClose={() => setVyresit(null)} onSaved={refresh} />}
    </div>
  )
}
