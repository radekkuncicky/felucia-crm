import { NextResponse } from 'next/server'
import { orgPrisma } from '@/lib/orgPrisma'
import { vybavaSession } from '@/lib/vybavaMobile'
import { vozidloUzivatele, zasobaVozidla, pohybyVozidla, prevodkaInclude, serializePrevodka, nazevSkladu } from '@/lib/vybava'
import { naradiInclude, serializeNaradi, protokolInclude, serializeProtokol } from '@/lib/vybavaApi'
import { terminyVozidla, zavadaInclude, serializeZavada } from '@/lib/vozovyPark'
import { toAbsoluteUrl } from '@/lib/mobile-helpers'

export { OPTIONS } from '@/lib/vybavaMobile'

// GET /api/mobile/vybava — karta technika: auto (zásoba, pohyby, převodky), nářadí, protokoly k podpisu.
// Bez cen. Pro správce navíc počet čekajících věcí týmu.
export async function GET(req: Request) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce, origin } = r.s
  const db = orgPrisma(orgId)

  const vozidlo = await vozidloUzivatele(orgId, userId)
  const [zasoba, pohyby, prevodky, inventura, naradi, protokoly, tymCekajici, zavady] = await Promise.all([
    vozidlo ? zasobaVozidla(orgId, vozidlo.id) : [],
    vozidlo ? pohybyVozidla(orgId, vozidlo.id, 30) : [],
    vozidlo
      ? db.prevodka.findMany({
          where: { orgId, OR: [{ zdrojVozidloId: vozidlo.id }, { cilVozidloId: vozidlo.id }] },
          include: prevodkaInclude, orderBy: { vytvoreno: 'desc' }, take: 15,
        })
      : [],
    vozidlo ? db.skladInventura.findFirst({ where: { orgId, vozidloId: vozidlo.id }, orderBy: { vytvoreno: 'desc' }, select: { id: true, stav: true, vytvoreno: true } }) : null,
    db.naradi.findMany({
      where: { orgId, drzitelId: userId, stav: { not: 'VYRAZENO' } },
      include: naradiInclude, orderBy: [{ vlastnik: 'asc' }, { nazev: 'asc' }],
    }),
    db.naradiProtokol.findMany({
      where: { orgId, stav: 'CEKA_NA_PODPIS', OR: [{ typ: { in: ['PREDANI', 'PREVOD'] }, komuUserId: userId }, { typ: 'VRACENI', odUserId: userId }] },
      include: protokolInclude, orderBy: { vytvoreno: 'desc' },
    }),
    jeSpravce
      ? Promise.all([
          db.prevodka.count({ where: { orgId, stav: { in: ['ZADOST', 'ODESLANO'] } } }),
          db.skladInventura.count({ where: { orgId, stav: 'ODESLANA' } }),
        ]).then(([a, b]) => a + b)
      : 0,
    vozidlo
      ? db.vozidloZavada.findMany({ where: { orgId, vozidloId: vozidlo.id, stav: 'OTEVRENA' }, include: zavadaInclude, orderBy: { vytvoreno: 'desc' } })
      : [],
  ])

  return NextResponse.json({
    jeSpravce,
    tymCekajici,
    vozidlo: vozidlo
      ? {
          id: vozidlo.id, nazev: vozidlo.nazev, spz: vozidlo.spz, popis: nazevSkladu(vozidlo),
          // vozový park (v1.3): termíny auta, stav km, otevřené závady — starší appky pole ignorují
          terminy: terminyVozidla(vozidlo),
          stavKm: vozidlo.stavKm, stavKmDatum: vozidlo.stavKmDatum?.toISOString() ?? null,
          zavady: zavady.map(z => serializeZavada(z, u => toAbsoluteUrl(u, origin) ?? u)),
        }
      : null,
    zasoba,
    pohyby,
    prevodky: prevodky.map(serializePrevodka),
    inventura: inventura ? { id: inventura.id, stav: inventura.stav, vytvoreno: inventura.vytvoreno.toISOString() } : null,
    naradi: naradi.map(n => serializeNaradi(n, false, origin)),
    kPodpisu: protokoly.map(serializeProtokol),
  })
}
