'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Dialog } from '@/components/ui/Dialog'
import { Button, buttonClasses } from '@/components/ui/Button'
import { Field, Input, Select, Textarea } from '@/components/ui/Field'
import { SignatureCanvas } from '@/components/SignatureCanvas'
import FilterDropdown from '@/components/ui/FilterDropdown'
import { confirmDialog } from '@/components/ui/confirm'
import { odpovidaHledani } from '@/lib/hledani'
import { cn } from '@/lib/cn'
import { formatKc } from '@/lib/format'
import { api, fmtDatum, fmtDatumCas, type Uzivatel } from './vybavaShared'

type RevizeStav = 'OK' | 'BRZY' | 'PROSLA' | null
type Naradi = {
  id: string; nazev: string; kategorie: string | null; vyrobce: string | null; model: string | null
  vyrobniCislo: string | null; inventarniCislo: string | null; fotoUrl: string | null; porizeno: string | null
  porizovaciCena: number | null; vlastnik: 'FIRMA' | 'TECHNIK'; drzitel: Uzivatel | null
  stav: 'OK' | 'V_OPRAVE' | 'ZTRACENO' | 'VYRAZENO'; revizeDo: string | null; revizeInterval: number | null
  revizeStav: RevizeStav; poznamka: string | null
}
type Protokol = {
  id: string; cislo: string; typ: 'PREDANI' | 'VRACENI' | 'PREVOD'; stav: 'CEKA_NA_PODPIS' | 'PODEPSANO' | 'ZRUSENO'
  od: Uzivatel | null; komu: Uzivatel | null; vytvoril: Uzivatel; poznamka: string | null; podepsal: string | null
  podepsano: string | null; vytvoreno: string; podepisujeId: string | null
  polozky: { id: string; naradiId: string; nazev: string; vyrobniCislo: string | null; inventarniCislo: string | null }[]
}

const STAV_LABEL: Record<Naradi['stav'], string> = { OK: 'V pořádku', V_OPRAVE: 'V opravě', ZTRACENO: 'Ztraceno', VYRAZENO: 'Vyřazeno' }
const TYP_LABEL: Record<Protokol['typ'], string> = { PREDANI: 'Předání', VRACENI: 'Vrácení', PREVOD: 'Převod' }

export function RevizeBadge({ stav, datum }: { stav: RevizeStav; datum: string | null }) {
  if (!stav || !datum) return <span className="text-muted">—</span>
  const cls = stav === 'PROSLA' ? 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300'
    : stav === 'BRZY' ? 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
    : 'bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300'
  return <span className={cn('text-xs px-2 py-0.5 rounded-full whitespace-nowrap', cls)}>{stav === 'PROSLA' ? 'Prošlá ' : ''}{fmtDatum(datum)}</span>
}

const dateInput = (iso: string | null) => (iso ? iso.slice(0, 10) : '')

function NaradiForm({ naradi, showCena, onClose, onSaved }: { naradi: Naradi | null; showCena: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    nazev: naradi?.nazev ?? '', kategorie: naradi?.kategorie ?? '', vyrobce: naradi?.vyrobce ?? '', model: naradi?.model ?? '',
    vyrobniCislo: naradi?.vyrobniCislo ?? '', inventarniCislo: naradi?.inventarniCislo ?? '',
    porizeno: dateInput(naradi?.porizeno ?? null), porizovaciCena: naradi?.porizovaciCena != null ? String(naradi.porizovaciCena) : '',
    revizeDo: dateInput(naradi?.revizeDo ?? null), revizeInterval: naradi?.revizeInterval != null ? String(naradi.revizeInterval) : '',
    stav: naradi?.stav ?? 'OK', poznamka: naradi?.poznamka ?? '',
  })
  const [loading, setLoading] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF(p => ({ ...p, [k]: e.target.value }))

  async function save() {
    setLoading(true)
    const body: Record<string, unknown> = {
      ...f,
      porizeno: f.porizeno || null, revizeDo: f.revizeDo || null,
      revizeInterval: f.revizeInterval || null,
      ...(showCena ? { porizovaciCena: f.porizovaciCena === '' ? null : Number(f.porizovaciCena.replace(',', '.')) } : {}),
    }
    if (!showCena) delete body.porizovaciCena
    const r = naradi ? await api(`/api/naradi/${naradi.id}`, 'PATCH', body) : await api('/api/naradi', 'POST', body)
    setLoading(false)
    if (r) { toast.success('Uloženo'); onSaved(); onClose() }
  }

  return (
    <Dialog open onClose={onClose} title={naradi ? 'Upravit nářadí' : 'Nové firemní nářadí'} size="xl" layer="top"
      footer={<><Button variant="secondary" onClick={onClose}>Zrušit</Button><Button onClick={save} loading={loading} disabled={!f.nazev.trim()}>Uložit</Button></>}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Název" required className="sm:col-span-2"><Input value={f.nazev} onChange={set('nazev')} placeholder="Vývěva, tlaková sada, lis na Cu…" /></Field>
        <Field label="Kategorie"><Input value={f.kategorie} onChange={set('kategorie')} placeholder="Chlazení, elektro, ruční…" /></Field>
        <Field label="Výrobce"><Input value={f.vyrobce} onChange={set('vyrobce')} /></Field>
        <Field label="Model"><Input value={f.model} onChange={set('model')} /></Field>
        <Field label="Výrobní číslo"><Input value={f.vyrobniCislo} onChange={set('vyrobniCislo')} /></Field>
        <Field label="Inventární číslo"><Input value={f.inventarniCislo} onChange={set('inventarniCislo')} /></Field>
        <Field label="Pořízeno"><Input type="date" value={f.porizeno} onChange={set('porizeno')} /></Field>
        {showCena && <Field label="Pořizovací cena (Kč)"><Input kind="castka" value={f.porizovaciCena} onChange={set('porizovaciCena')} /></Field>}
        <Field label="Revize / kalibrace do" hint="14 dní předem přijde upozornění držiteli i vám"><Input type="date" value={f.revizeDo} onChange={set('revizeDo')} /></Field>
        <Field label="Interval revize (měsíce)"><Input kind="cislo" value={f.revizeInterval} onChange={set('revizeInterval')} placeholder="12" /></Field>
        {naradi && (
          <Field label="Stav">
            <Select value={f.stav} onChange={set('stav')}>
              {(Object.keys(STAV_LABEL) as Naradi['stav'][]).map(s => <option key={s} value={s}>{STAV_LABEL[s]}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Poznámka" className="sm:col-span-2"><Textarea rows={2} value={f.poznamka} onChange={set('poznamka')} /></Field>
      </div>
    </Dialog>
  )
}

/** Podpis protokolu na místě (přebírající podepisuje na monitoru/tabletu správce). */
function PodpisDialog({ protokol, onClose, onDone }: { protokol: Protokol; onClose: () => void; onDone: () => void }) {
  const [podpis, setPodpis] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const kdo = protokol.typ === 'VRACENI' ? protokol.od?.jmeno : protokol.komu?.jmeno
  async function podepsat() {
    setLoading(true)
    const r = await api(`/api/naradi/protokoly/${protokol.id}`, 'POST', { akce: 'PODEPSAT', podpisSvg: podpis, podepsal: kdo })
    setLoading(false)
    if (r) { toast.success('Protokol podepsán'); onDone(); onClose() }
  }
  return (
    <Dialog open onClose={onClose} title={`Podpis ${protokol.cislo}`} size="lg" layer="top"
      footer={<><Button variant="secondary" onClick={onClose}>Zrušit</Button><Button onClick={podepsat} loading={loading} disabled={!podpis}>Potvrdit podpis</Button></>}>
      <div className="space-y-3">
        <p className="text-sm text-fg">{TYP_LABEL[protokol.typ]}: {protokol.polozky.map(p => p.nazev).join(', ')}</p>
        <p className="text-sm text-muted">Podepisuje <strong className="text-fg">{kdo ?? '—'}</strong> — svým podpisem potvrzuje {protokol.typ === 'VRACENI' ? 'vrácení' : 'převzetí'} uvedeného nářadí.</p>
        <SignatureCanvas onChange={setPodpis} />
      </div>
    </Dialog>
  )
}

function ProtokolRadek({ p, canEdit, onChanged }: { p: Protokol; canEdit: boolean; onChanged: () => void }) {
  const [podpis, setPodpis] = useState(false)
  async function zrusit() {
    if (!(await confirmDialog(`Zrušit protokol ${p.cislo}? Nářadí zůstane u současného držitele.`, { danger: true, confirmLabel: 'Zrušit protokol' }))) return
    const r = await api(`/api/naradi/protokoly/${p.id}`, 'POST', { akce: 'ZRUSIT' })
    if (r) { toast.success('Protokol zrušen'); onChanged() }
  }
  const smer = p.typ === 'PREDANI' ? `→ ${p.komu?.jmeno}` : p.typ === 'VRACENI' ? `${p.od?.jmeno} → firma` : `${p.od?.jmeno} → ${p.komu?.jmeno}`
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
      <span className="font-medium text-fg">{p.cislo}</span>
      <span className="text-muted">{TYP_LABEL[p.typ]} {smer} · {p.polozky.length === 1 ? p.polozky[0].nazev : `${p.polozky.length} ks`} · {fmtDatum(p.vytvoreno)}</span>
      <span className="ml-auto flex flex-wrap gap-1">
        {p.stav === 'CEKA_NA_PODPIS' && canEdit && <Button size="sm" onClick={() => setPodpis(true)}>Podepsat na místě</Button>}
        {p.stav === 'CEKA_NA_PODPIS' && canEdit && <Button size="sm" variant="ghost" onClick={zrusit}>Zrušit</Button>}
        {p.stav === 'PODEPSANO' && <span className="text-xs text-green-700 dark:text-green-400 self-center mr-1">Podepsáno {p.podepsano && fmtDatumCas(p.podepsano)}</span>}
        <a className={buttonClasses({ size: 'sm', variant: 'ghost' })} href={`/api/naradi/protokoly/${p.id}/pdf?inline=1`} target="_blank" rel="noopener noreferrer">PDF</a>
      </span>
      {podpis && <PodpisDialog protokol={p} onClose={() => setPodpis(false)} onDone={onChanged} />}
    </div>
  )
}

function PredatDialog({ naradi, typ, uzivatele, onClose, onDone }: { naradi: Naradi[]; typ: Protokol['typ']; uzivatele: Uzivatel[]; onClose: () => void; onDone: (p: Protokol) => void }) {
  const [komu, setKomu] = useState('')
  const [poznamka, setPoznamka] = useState('')
  const [loading, setLoading] = useState(false)
  const drzitel = naradi[0]?.drzitel
  async function vytvorit() {
    setLoading(true)
    const r = await api<{ protokol: Protokol }>('/api/naradi/protokoly', 'POST', { typ, naradiIds: naradi.map(n => n.id), komuUserId: komu || null, poznamka })
    setLoading(false)
    if (r) { onDone(r.protokol); onClose() }
  }
  const nadpis = typ === 'PREDANI' ? 'Předat nářadí' : typ === 'VRACENI' ? 'Vrátit nářadí do firmy' : 'Převést nářadí na kolegu'
  return (
    <Dialog open onClose={onClose} title={nadpis} layer="top"
      footer={<><Button variant="secondary" onClick={onClose}>Zrušit</Button><Button onClick={vytvorit} loading={loading} disabled={typ !== 'VRACENI' && !komu}>Vytvořit protokol</Button></>}>
      <div className="space-y-3">
        <ul className="text-sm text-fg list-disc pl-5">{naradi.map(n => <li key={n.id}>{n.nazev}{n.vyrobniCislo && <span className="text-muted"> · v. č. {n.vyrobniCislo}</span>}</li>)}</ul>
        {typ !== 'PREDANI' && drzitel && <p className="text-sm text-muted">Současný držitel: <strong className="text-fg">{drzitel.jmeno}</strong></p>}
        {typ !== 'VRACENI' && (
          <Field label="Komu" required>
            <Select value={komu} onChange={e => setKomu(e.target.value)}>
              <option value="">— vyberte —</option>
              {uzivatele.filter(u => u.id !== drzitel?.id).map(u => <option key={u.id} value={u.id}>{u.jmeno}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Poznámka do protokolu"><Input value={poznamka} onChange={e => setPoznamka(e.target.value)} placeholder="např. včetně kufru a 2 baterií" /></Field>
        <p className="text-xs text-muted">Držitel se změní až po podpisu. {typ === 'VRACENI' ? 'Vracející' : 'Přebírající'} podepíše v appce Felucia Tech (přijde mu notifikace), nebo hned tady na místě.</p>
      </div>
    </Dialog>
  )
}

function NaradiDetail({ id, canEdit, showCena, uzivatele, onClose, onChanged }: { id: string; canEdit: boolean; showCena: boolean; uzivatele: Uzivatel[]; onClose: () => void; onChanged: () => void }) {
  const [data, setData] = useState<{ naradi: Naradi; protokoly: Protokol[] } | null>(null)
  const [edit, setEdit] = useState(false)
  const [predat, setPredat] = useState<Protokol['typ'] | null>(null)
  const [volbaPodpisu, setVolbaPodpisu] = useState<Protokol | null>(null)
  const [podpisTed, setPodpisTed] = useState<Protokol | null>(null)
  const load = useCallback(async () => {
    const r = await api<{ naradi: Naradi; protokoly: Protokol[] }>(`/api/naradi/${id}`)
    if (r) setData(r)
  }, [id])
  useEffect(() => { load() }, [load])
  const refresh = () => { load(); onChanged() }
  const n = data?.naradi
  const ceka = data?.protokoly.some(p => p.stav === 'CEKA_NA_PODPIS')

  async function smazat() {
    if (!n || !(await confirmDialog(`Smazat ${n.nazev}? S historií protokolů se nářadí jen vyřadí.`, { danger: true, confirmLabel: 'Smazat' }))) return
    const r = await api<{ vyrazeno?: boolean }>(`/api/naradi/${id}`, 'DELETE')
    if (r) { toast.success(r.vyrazeno ? 'Nářadí vyřazeno' : 'Nářadí smazáno'); onChanged(); onClose() }
  }

  return (
    <>
      <Dialog open onClose={onClose} size="xl" title={n?.nazev ?? 'Načítám…'}>
        {!n ? <p className="py-8 text-center text-sm text-muted">Načítám…</p> : (
          <div className="space-y-5">
            <div className="flex gap-4">
              {n.fotoUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- /uploads jde přes autorizovanou API route
                <img src={n.fotoUrl} alt="" className="w-28 h-28 object-cover rounded-lg border border-line" />
              )}
              <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm flex-1">
                <dt className="text-muted">Držitel</dt><dd className="text-fg font-medium">{n.drzitel?.jmeno ?? 'Ve firmě (volné)'}</dd>
                <dt className="text-muted">Vlastník</dt><dd className="text-fg">{n.vlastnik === 'FIRMA' ? 'Firma' : 'Vlastní nářadí technika'}</dd>
                {(n.vyrobce || n.model) && <><dt className="text-muted">Výrobce / model</dt><dd className="text-fg">{[n.vyrobce, n.model].filter(Boolean).join(' ')}</dd></>}
                {n.vyrobniCislo && <><dt className="text-muted">Výrobní číslo</dt><dd className="text-fg">{n.vyrobniCislo}</dd></>}
                {n.inventarniCislo && <><dt className="text-muted">Inventární číslo</dt><dd className="text-fg">{n.inventarniCislo}</dd></>}
                <dt className="text-muted">Stav</dt><dd className="text-fg">{STAV_LABEL[n.stav]}</dd>
                <dt className="text-muted">Revize</dt><dd><RevizeBadge stav={n.revizeStav} datum={n.revizeDo} />{n.revizeInterval && <span className="text-xs text-muted ml-2">á {n.revizeInterval} měs.</span>}</dd>
                {n.porizeno && <><dt className="text-muted">Pořízeno</dt><dd className="text-fg">{fmtDatum(n.porizeno)}{n.porizovaciCena != null && ` · ${formatKc(n.porizovaciCena)}`}</dd></>}
                {n.poznamka && <><dt className="text-muted">Poznámka</dt><dd className="text-fg">{n.poznamka}</dd></>}
              </dl>
            </div>
            {canEdit && n.vlastnik === 'FIRMA' && (
              <div className="flex flex-wrap gap-2">
                {!n.drzitel && <Button size="sm" disabled={ceka} onClick={() => setPredat('PREDANI')}>Předat technikovi</Button>}
                {n.drzitel && <Button size="sm" disabled={ceka} onClick={() => setPredat('PREVOD')}>Převést na kolegu</Button>}
                {n.drzitel && <Button size="sm" variant="secondary" disabled={ceka} onClick={() => setPredat('VRACENI')}>Vrátit do firmy</Button>}
                <Button size="sm" variant="ghost" onClick={() => setEdit(true)}>Upravit</Button>
                <Button size="sm" variant="ghost" onClick={smazat}>Smazat</Button>
              </div>
            )}
            {ceka && <p className="text-sm text-amber-700 dark:text-amber-400">Čeká na podpis protokolu — další předání půjde až po podpisu nebo zrušení.</p>}
            {n.vlastnik === 'FIRMA' && (
              <section>
                <h3 className="font-semibold text-fg mb-2">Historie předání</h3>
                {data!.protokoly.length === 0 ? <p className="text-sm text-muted">Zatím nikomu nepředáno.</p> : (
                  <div className="divide-y divide-line border border-line rounded-lg">
                    {data!.protokoly.map(p => <ProtokolRadek key={p.id} p={p} canEdit={canEdit} onChanged={refresh} />)}
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </Dialog>
      {edit && n && <NaradiForm naradi={n} showCena={showCena} onClose={() => setEdit(false)} onSaved={refresh} />}
      {predat && n && (
        <PredatDialog naradi={[n]} typ={predat} uzivatele={uzivatele} onClose={() => setPredat(null)}
          onDone={p => { refresh(); toast.success(`Protokol ${p.cislo} vytvořen`); setVolbaPodpisu(p) }} />
      )}
      {volbaPodpisu && (
        <Dialog open onClose={() => setVolbaPodpisu(null)} title="Kdo podepíše?" size="sm" layer="top"
          footer={<>
            <Button variant="secondary" onClick={() => setVolbaPodpisu(null)}>Podepíše v appce</Button>
            <Button onClick={() => { setPodpisTed(volbaPodpisu); setVolbaPodpisu(null) }}>Podepsat teď</Button>
          </>}>
          <p className="text-sm text-muted">{(volbaPodpisu.typ === 'VRACENI' ? volbaPodpisu.od?.jmeno : volbaPodpisu.komu?.jmeno) ?? 'Kolega'} dostal notifikaci do appky. Pokud stojí vedle vás, může podepsat hned tady.</p>
        </Dialog>
      )}
      {podpisTed && <PodpisDialog protokol={podpisTed} onClose={() => setPodpisTed(null)} onDone={refresh} />}
    </>
  )
}

export default function NaradiTab({ canEdit, showCena, uzivatele, search }: { canEdit: boolean; showCena: boolean; uzivatele: Uzivatel[]; search: string }) {
  const [naradi, setNaradi] = useState<Naradi[] | null>(null)
  const [cekajici, setCekajici] = useState<Protokol[]>([])
  const [drzitel, setDrzitel] = useState('')
  const [vlastnik, setVlastnik] = useState<'' | 'FIRMA' | 'TECHNIK'>('FIRMA')
  const [jenRevize, setJenRevize] = useState(false)
  const [vyrazene, setVyrazene] = useState(false)
  const [detail, setDetail] = useState<string | null>(null)
  const [nove, setNove] = useState(false)

  const load = useCallback(async () => {
    const r = await api<{ naradi: Naradi[]; cekajici: Protokol[] }>('/api/naradi')
    if (r) { setNaradi(r.naradi); setCekajici(r.cekajici) }
  }, [])
  useEffect(() => { load() }, [load])

  const list = useMemo(() => (naradi ?? []).filter(n => {
    if (!vyrazene && n.stav === 'VYRAZENO') return false
    if (vlastnik && n.vlastnik !== vlastnik) return false
    if (drzitel === '__volne' ? n.drzitel : drzitel && n.drzitel?.id !== drzitel) return false
    if (jenRevize && n.revizeStav !== 'BRZY' && n.revizeStav !== 'PROSLA') return false
    if (search && !odpovidaHledani(search, n.nazev, n.vyrobce, n.model, n.vyrobniCislo, n.inventarniCislo, n.kategorie, n.drzitel?.jmeno)) return false
    return true
  }), [naradi, vyrazene, vlastnik, drzitel, jenRevize, search])

  const kRevizi = (naradi ?? []).filter(n => n.stav !== 'VYRAZENO' && (n.revizeStav === 'BRZY' || n.revizeStav === 'PROSLA')).length

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <FilterDropdown value={vlastnik} onChange={v => setVlastnik(v as typeof vlastnik)} options={[
          { value: 'FIRMA', label: 'Firemní nářadí' }, { value: 'TECHNIK', label: 'Vlastní nářadí techniků' }, { value: '', label: 'Vše' },
        ]} />
        <FilterDropdown value={drzitel} onChange={setDrzitel} options={[
          { value: '', label: 'Všichni držitelé' }, { value: '__volne', label: 'Volné (ve firmě)' }, ...uzivatele.map(u => ({ value: u.id, label: u.jmeno })),
        ]} />
        <label className="inline-flex items-center gap-2 text-sm text-muted cursor-pointer">
          <input type="checkbox" checked={jenRevize} onChange={e => setJenRevize(e.target.checked)} /> Revize do 30 dní{kRevizi > 0 && <span className="text-red-600 font-medium">({kRevizi})</span>}
        </label>
        <label className="inline-flex items-center gap-2 text-sm text-muted cursor-pointer">
          <input type="checkbox" checked={vyrazene} onChange={e => setVyrazene(e.target.checked)} /> Vyřazené
        </label>
        {canEdit && <Button className="ml-auto" onClick={() => setNove(true)}>+ Nové nářadí</Button>}
      </div>

      {cekajici.length > 0 && (
        <section className="bg-amber-50 dark:bg-amber-900/20 border border-amber-300 dark:border-amber-700 rounded-xl">
          <h3 className="px-3 pt-3 font-semibold text-fg text-sm">Čeká na podpis ({cekajici.length})</h3>
          <div className="divide-y divide-amber-200 dark:divide-amber-800">{cekajici.map(p => <ProtokolRadek key={p.id} p={p} canEdit={canEdit} onChanged={load} />)}</div>
        </section>
      )}

      {naradi === null ? (
        <p className="text-sm text-muted py-8 text-center">Načítám…</p>
      ) : list.length === 0 ? (
        <div className="bg-surface border border-line rounded-xl p-10 text-center">
          <p className="text-fg font-medium">{naradi.length ? 'Nic neodpovídá filtru' : 'Zatím žádné nářadí'}</p>
          <p className="text-sm text-muted mt-1">Zapište firemní nářadí (vývěvy, tlakové sady, lisy, detektory…) a předávejte ho technikům s podpisem převzetí.</p>
        </div>
      ) : (
        <div className="bg-surface border border-line rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-muted uppercase text-left border-b border-line">
                <th className="px-4 py-2">Nářadí</th><th className="px-4 py-2">Výr. / inv. číslo</th><th className="px-4 py-2">Držitel</th><th className="px-4 py-2">Stav</th><th className="px-4 py-2">Revize</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.map(n => (
                <tr key={n.id} onClick={() => setDetail(n.id)} className="cursor-pointer hover:bg-surface-2">
                  <td className="px-4 py-2"><span className="text-fg font-medium">{n.nazev}</span>{(n.vyrobce || n.kategorie) && <span className="block text-xs text-muted">{[n.kategorie, n.vyrobce, n.model].filter(Boolean).join(' · ')}</span>}</td>
                  <td className="px-4 py-2 text-muted">{[n.vyrobniCislo, n.inventarniCislo].filter(Boolean).join(' / ') || '—'}</td>
                  <td className="px-4 py-2 text-fg">{n.drzitel?.jmeno ?? <span className="text-muted">ve firmě</span>}</td>
                  <td className={cn('px-4 py-2', n.stav === 'OK' ? 'text-muted' : 'text-red-600')}>{STAV_LABEL[n.stav]}</td>
                  <td className="px-4 py-2"><RevizeBadge stav={n.revizeStav} datum={n.revizeDo} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {nove && <NaradiForm naradi={null} showCena={showCena} onClose={() => setNove(false)} onSaved={load} />}
      {detail && <NaradiDetail id={detail} canEdit={canEdit} showCena={showCena} uzivatele={uzivatele} onClose={() => setDetail(null)} onChanged={load} />}
    </div>
  )
}
