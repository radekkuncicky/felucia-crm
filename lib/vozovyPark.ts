/**
 * Evidence vozového parku: termíny auta (STK, pojištění, dálniční známka, servis),
 * stav tachometru a závady nahlášené řidičem. Staví na modelu `Vozidlo` (= i sklad v autě).
 *
 * Oprávnění: čtení = sklad ≠ ZADNY, správa = sklad PLNY (stejně jako vozidla ve Skladu).
 * Upozornění: worker `vozidla-terminy` (7:20) 30 a 14 dní předem a v den propadnutí;
 * servis podle km hlídá zápis km (překročení hranice 1 000 km před servisem a servisu samotného).
 */
import type { PrismaClient, Prisma } from '@prisma/client'
import { orgPrisma } from './orgPrisma'
import { VybavaError } from './vybava'
import { listUsersWithPermValue } from './zakazkyHelpers'
import { sendPushToUsers } from './push'
import { formatDate } from './format'

export * from './vozovyParkTerminy'
import { TERMINY, UPOZORNIT_PREDEM, SERVIS_KM_PREDEM, dnesPraha, plusDni, isoDen, terminyVozidla, souhrnTerminu, fmtKm } from './vozovyParkTerminy'

/** Čtení datumu z API (YYYY-MM-DD nebo ISO). '' / null = smazat. undefined = beze změny. */
export function parseDen(v: unknown): Date | null | undefined {
  if (v === undefined) return undefined
  if (v === null || v === '') return null
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v)) throw new VybavaError('Neplatné datum')
  const d = new Date(`${v.slice(0, 10)}T00:00:00.000Z`)
  if (Number.isNaN(d.getTime())) throw new VybavaError('Neplatné datum')
  return d
}

export function parseKm(v: unknown, povinne = false): number | null {
  if ((v === null || v === undefined || v === '') && !povinne) return null
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/\s/g, ''))
  if (!Number.isInteger(n) || n < 0 || n > 3_000_000) throw new VybavaError('Zadejte stav km jako celé číslo')
  return n
}

/** Správci vozového parku = sklad PLNY */
export function spravciParku(orgId: string) {
  return listUsersWithPermValue(orgId, 'sklad', 'PLNY')
}

async function upozornit(orgId: string, v: { id: string; ridicId: string | null }, zprava: string, opts: { title: string; bezRidice?: boolean; krome?: string }) {
  const prijemci = new Set((await spravciParku(orgId)).map(u => u.id))
  if (v.ridicId && !opts.bezRidice) prijemci.add(v.ridicId)
  if (opts.krome) prijemci.delete(opts.krome)
  if (!prijemci.size) return
  await orgPrisma(orgId).notification.createMany({
    data: Array.from(prijemci).map(userId => ({ orgId, userId, typ: 'VOZIDLO', zprava, url: `/vozidla/${v.id}` })),
  })
  if (v.ridicId && !opts.bezRidice && v.ridicId !== opts.krome) {
    await sendPushToUsers(orgId, [v.ridicId], { title: opts.title, body: zprava, data: { type: 'vybava', tab: 'auto' } })
  }
}

/**
 * Zápis stavu tachometru. Řidič nesmí jít pod poslední stav (správce smí — oprava překlepu).
 * Při překročení hranice servisu podle km pošle upozornění.
 */
export async function zapsatKm(orgId: string, vozidloId: string, km: number, userId: string, jeSpravce: boolean) {
  const db = orgPrisma(orgId)
  const v = await db.vozidlo.findFirst({ where: { id: vozidloId, orgId } })
  if (!v) throw new VybavaError('Vozidlo nenalezeno', 404)
  if (v.stavKm != null && km < v.stavKm && !jeSpravce) {
    throw new VybavaError(`Stav km nemůže být nižší než poslední zapsaný (${fmtKm(v.stavKm)})`)
  }
  if (v.stavKm != null && km - v.stavKm > 50_000) throw new VybavaError(`Skok o víc než 50 000 km — zkontrolujte číslo (poslední ${fmtKm(v.stavKm)})`)
  const [zaznam] = await db.$transaction([
    db.vozidloKm.create({ data: { orgId, vozidloId, km, zadalId: userId } }),
    db.vozidlo.update({ where: { id: vozidloId }, data: { stavKm: km, stavKmDatum: new Date() } }),
  ])
  if (v.servisKm != null && v.stavKm != null) {
    const nazev = v.spz ? `${v.nazev} (${v.spz})` : v.nazev
    if (v.stavKm < v.servisKm && km >= v.servisKm) {
      await upozornit(orgId, v, `${nazev}: servisní prohlídka při ${fmtKm(v.servisKm)} — teď ${fmtKm(km)}, objednejte servis`, { title: 'Servis auta' })
    } else if (v.stavKm < v.servisKm - SERVIS_KM_PREDEM && km >= v.servisKm - SERVIS_KM_PREDEM) {
      await upozornit(orgId, v, `${nazev}: za ${fmtKm(v.servisKm - km)} servisní prohlídka (při ${fmtKm(v.servisKm)})`, { title: 'Servis auta' })
    }
  }
  return zaznam
}

export async function nahlasitZavadu(orgId: string, vozidloId: string, data: { popis: string; km: number | null; fotoUrl: string | null }, userId: string, jmeno: string) {
  const db = orgPrisma(orgId)
  const v = await db.vozidlo.findFirst({ where: { id: vozidloId, orgId } })
  if (!v) throw new VybavaError('Vozidlo nenalezeno', 404)
  const zavada = await db.vozidloZavada.create({ data: { orgId, vozidloId, popis: data.popis, km: data.km, fotoUrl: data.fotoUrl, nahlasilId: userId } })
  const nazev = v.spz ? `${v.nazev} (${v.spz})` : v.nazev
  await upozornit(orgId, v, `${jmeno} hlásí závadu na ${nazev}: ${data.popis.slice(0, 120)}`, { title: 'Závada auta', bezRidice: true, krome: userId })
  return zavada
}

export const zavadaInclude = {
  nahlasil: { select: { id: true, jmeno: true } },
  vyresil: { select: { id: true, jmeno: true } },
} satisfies Prisma.VozidloZavadaInclude

export function serializeZavada(z: Prisma.VozidloZavadaGetPayload<{ include: typeof zavadaInclude }>, podepsat: (u: string) => string = u => u) {
  return {
    id: z.id, popis: z.popis, km: z.km, stav: z.stav,
    fotoUrl: z.fotoUrl ? podepsat(z.fotoUrl) : null,
    nahlasil: z.nahlasil?.jmeno ?? null, vyresil: z.vyresil?.jmeno ?? null,
    reseni: z.reseni, vyreseno: z.vyreseno?.toISOString() ?? null, vytvoreno: z.vytvoreno.toISOString(),
  }
}

export function serializeParkVozidlo(v: Prisma.VozidloGetPayload<object> & { ridic?: { id: string; jmeno: string } | null }, now = new Date()) {
  const terminy = terminyVozidla(v, now)
  return {
    id: v.id, nazev: v.nazev, spz: v.spz, aktivni: v.aktivni, poznamka: v.poznamka,
    ridic: v.ridic ?? null,
    vin: v.vin, rokVyroby: v.rokVyroby,
    stkDo: isoDen(v.stkDo), pojisteniDo: isoDen(v.pojisteniDo), havarijniDo: isoDen(v.havarijniDo),
    dalnicniZnamkaDo: isoDen(v.dalnicniZnamkaDo), servisDo: isoDen(v.servisDo), servisKm: v.servisKm,
    stavKm: v.stavKm, stavKmDatum: v.stavKmDatum?.toISOString() ?? null,
    terminy, souhrn: souhrnTerminu(terminy),
  }
}

/**
 * Denní sweep (worker, bare prisma jako owner): termíny, které propadnou za 30 / 14 dní nebo dnes.
 * Jen konkrétní dny → bez denního spamu a bez značky v DB (stejně jako revize nářadí).
 */
export async function sweepTerminyVozidel(prisma: PrismaClient, now = new Date()): Promise<number> {
  const dnes = dnesPraha(now)
  const posuny = [...UPOZORNIT_PREDEM, 0]
  const dny = posuny.map(n => plusDni(dnes, n))
  const vozidla = await prisma.vozidlo.findMany({
    where: { aktivni: true, OR: TERMINY.map(t => ({ [t.key]: { in: dny } })) },
  })
  let odeslano = 0
  for (const v of vozidla) {
    const nazev = v.spz ? `${v.nazev} (${v.spz})` : v.nazev
    for (const t of TERMINY) {
      const d = v[t.key]
      if (!d) continue
      const dni = Math.round((d.getTime() - dnes.getTime()) / 86400_000)
      if (!posuny.includes(dni as never)) continue
      const zprava = dni === 0
        ? `${nazev}: dnes končí ${t.label.toLowerCase()}`
        : `${nazev}: ${t.label} končí za ${dni} dní (${formatDate(d)})`
      await upozornit(v.orgId, v, zprava, { title: t.label })
      odeslano++
    }
  }
  return odeslano
}
