/** Termíny vozidel — čisté funkce (bez DB), použitelné i v klientských komponentách. Viz lib/vozovyPark.ts. */
import type { Prisma } from '@prisma/client'
import { formatCislo, formatDate } from './format'

export const TERMINY = [
  { key: 'stkDo', label: 'STK' },
  { key: 'pojisteniDo', label: 'Povinné ručení' },
  { key: 'havarijniDo', label: 'Havarijní pojištění' },
  { key: 'dalnicniZnamkaDo', label: 'Dálniční známka' },
  { key: 'servisDo', label: 'Servisní prohlídka' },
] as const
export type TerminKey = (typeof TERMINY)[number]['key']

/** Upozornění předem (dny) — a navíc v den propadnutí */
export const UPOZORNIT_PREDEM = [30, 14] as const
/** Termín je „brzy“ do tolika dní */
export const BRZY_DNI = 30
/** Servis podle km: upozornit tolik km předem */
export const SERVIS_KM_PREDEM = 1000

export type TerminStav = 'OK' | 'BRZY' | 'PROSLE'
export interface TerminInfo {
  key: TerminKey | 'servisKm'
  label: string
  /** YYYY-MM-DD */
  datum: string | null
  /** Dní do termínu (záporné = po termínu) */
  dni: number | null
  /** Jen servis podle km */
  km: number | null
  zbyvaKm: number | null
  stav: TerminStav
}

type VozidloTerminy = Pick<Prisma.VozidloGetPayload<object>,
  'stkDo' | 'pojisteniDo' | 'havarijniDo' | 'dalnicniZnamkaDo' | 'servisDo' | 'servisKm' | 'stavKm'>

/** Dnešní den v Praze jako UTC půlnoc (sedí na sloupce @db.Date) */
export function dnesPraha(now = new Date()): Date {
  const s = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  return new Date(`${s}T00:00:00.000Z`)
}

export function plusDni(d: Date, n: number) {
  return new Date(d.getTime() + n * 86400_000)
}

export function isoDen(d: Date | null): string | null {
  return d ? d.toISOString().slice(0, 10) : null
}

export function terminyVozidla(v: VozidloTerminy, now = new Date()): TerminInfo[] {
  const dnes = dnesPraha(now)
  const out: TerminInfo[] = []
  for (const t of TERMINY) {
    const d = v[t.key]
    if (!d) continue
    const dni = Math.round((d.getTime() - dnes.getTime()) / 86400_000)
    out.push({ key: t.key, label: t.label, datum: isoDen(d), dni, km: null, zbyvaKm: null, stav: dni < 0 ? 'PROSLE' : dni <= BRZY_DNI ? 'BRZY' : 'OK' })
  }
  if (v.servisKm != null) {
    const zbyvaKm = v.stavKm != null ? v.servisKm - v.stavKm : null
    out.push({
      key: 'servisKm', label: 'Servis podle km', datum: null, dni: null, km: v.servisKm, zbyvaKm,
      stav: zbyvaKm == null ? 'OK' : zbyvaKm <= 0 ? 'PROSLE' : zbyvaKm <= SERVIS_KM_PREDEM ? 'BRZY' : 'OK',
    })
  }
  const poradi = { PROSLE: 0, BRZY: 1, OK: 2 }
  return out.sort((a, b) => poradi[a.stav] - poradi[b.stav] || (a.dni ?? 1e9) - (b.dni ?? 1e9))
}

/** Nejhorší stav ze všech termínů (null = nic nevyplněno) */
export function souhrnTerminu(t: TerminInfo[]): TerminStav | null {
  if (!t.length) return null
  return t.some(x => x.stav === 'PROSLE') ? 'PROSLE' : t.some(x => x.stav === 'BRZY') ? 'BRZY' : 'OK'
}

export function textTerminu(t: TerminInfo): string {
  if (t.key === 'servisKm') {
    if (t.zbyvaKm == null) return `při ${fmtKm(t.km!)}`
    return t.zbyvaKm <= 0 ? `překročeno o ${fmtKm(-t.zbyvaKm)}` : `za ${fmtKm(t.zbyvaKm)} (při ${fmtKm(t.km!)})`
  }
  const dni = t.dni!
  if (dni < 0) return `propadlo ${formatDate(new Date(t.datum!))}`
  if (dni === 0) return 'dnes'
  return `${formatDate(new Date(t.datum!))} (za ${dni} ${dni === 1 ? 'den' : dni < 5 ? 'dny' : 'dní'})`
}

export function fmtKm(km: number) {
  return `${formatCislo(km)} km`
}
