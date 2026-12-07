import { NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { VybavaError, stavRevize, nazevSkladu } from './vybava'
import { toAbsoluteUrl } from './mobile-helpers'

/** VybavaError → 4xx s českou hláškou, jinak 500. */
export function vybavaChyba(e: unknown) {
  if (e instanceof VybavaError) return NextResponse.json({ error: e.message }, { status: e.status })
  console.error('Výbava API error:', e)
  return NextResponse.json({ error: 'Něco se pokazilo, zkuste to znovu.' }, { status: 500 })
}

export async function readJson<T = Record<string, unknown>>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T
  } catch {
    throw new VybavaError('Neplatný požadavek', 400)
  }
}

export const str = (v: unknown, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
export const datum = (v: unknown) => {
  if (v === null || v === '') return null
  if (typeof v !== 'string') return undefined
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? undefined : d
}

export const naradiInclude = {
  drzitel: { select: { id: true, jmeno: true } },
} satisfies Prisma.NaradiInclude

/** Nářadí do JSON. Pořizovací cena jen pro správce (`sCenou`). */
export function serializeNaradi(n: Prisma.NaradiGetPayload<{ include: typeof naradiInclude }>, sCenou: boolean, origin?: string) {
  return {
    id: n.id,
    nazev: n.nazev,
    kategorie: n.kategorie,
    vyrobce: n.vyrobce,
    model: n.model,
    vyrobniCislo: n.vyrobniCislo,
    inventarniCislo: n.inventarniCislo,
    fotoUrl: n.fotoUrl ? (origin ? toAbsoluteUrl(n.fotoUrl, origin) : n.fotoUrl) : null,
    porizeno: n.porizeno?.toISOString() ?? null,
    porizovaciCena: sCenou && n.porizovaciCena != null ? Number(n.porizovaciCena) : null,
    vlastnik: n.vlastnik,
    drzitel: n.drzitel,
    stav: n.stav,
    revizeDo: n.revizeDo?.toISOString() ?? null,
    revizeInterval: n.revizeInterval,
    revizeStav: stavRevize(n.revizeDo),
    poznamka: n.poznamka,
  }
}

export const protokolInclude = {
  polozky: { select: { id: true, naradiId: true, nazev: true, vyrobniCislo: true, inventarniCislo: true } },
  odUser: { select: { id: true, jmeno: true } },
  komuUser: { select: { id: true, jmeno: true } },
  vytvoril: { select: { id: true, jmeno: true } },
} satisfies Prisma.NaradiProtokolInclude

export function serializeProtokol(p: Prisma.NaradiProtokolGetPayload<{ include: typeof protokolInclude }>) {
  return {
    id: p.id,
    cislo: p.cislo,
    typ: p.typ,
    stav: p.stav,
    od: p.odUser,
    komu: p.komuUser,
    vytvoril: p.vytvoril,
    poznamka: p.poznamka,
    podepsal: p.podepsal,
    podepsano: p.podepsano?.toISOString() ?? null,
    vytvoreno: p.vytvoreno.toISOString(),
    /** kdo má podepsat */
    podepisujeId: p.typ === 'VRACENI' ? p.odUserId : p.komuUserId,
    polozky: p.polozky,
  }
}

export function serializeVozidlo(v: { id: string; nazev: string; spz: string | null; aktivni: boolean; poznamka: string | null; ridic: { id: string; jmeno: string } | null }) {
  return { id: v.id, nazev: v.nazev, spz: v.spz, aktivni: v.aktivni, poznamka: v.poznamka, ridic: v.ridic, popis: nazevSkladu(v) }
}
