import { NextResponse } from 'next/server'
import { orgPrisma } from '@/lib/orgPrisma'
import { vybavaSession, spravceOnly } from '@/lib/vybavaMobile'
import { prevodkaInclude, serializePrevodka, nazevSkladu, stavRevize } from '@/lib/vybava'
import { naradiInclude, serializeNaradi, protokolInclude, serializeProtokol } from '@/lib/vybavaApi'

export { OPTIONS } from '@/lib/vybavaMobile'

// GET /api/mobile/vybava/tym — správce: auta týmu, čekající žádosti/vrácení/inventury,
// lidé (pro předání nářadí), volné firemní nářadí, nářadí u lidí a protokoly k podpisu.
export async function GET(req: Request) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, jeSpravce, origin } = r.s
  const deny = spravceOnly(jeSpravce)
  if (deny) return deny
  const db = orgPrisma(orgId)
  const [vozidla, prevodky, inventury, lide, naradi, protokoly] = await Promise.all([
    db.vozidlo.findMany({ where: { orgId, aktivni: true }, include: { ridic: { select: { id: true, jmeno: true } } }, orderBy: { nazev: 'asc' } }),
    db.prevodka.findMany({ where: { orgId, stav: { in: ['ZADOST', 'ODESLANO'] } }, include: prevodkaInclude, orderBy: { vytvoreno: 'asc' } }),
    db.skladInventura.findMany({
      where: { orgId, stav: 'ODESLANA' },
      include: { provedl: { select: { jmeno: true } }, vozidlo: { select: { nazev: true, spz: true } }, polozky: { select: { ocekavano: true, skutecnost: true } } },
      orderBy: { vytvoreno: 'asc' },
    }),
    db.user.findMany({ where: { orgId, aktivni: true }, select: { id: true, jmeno: true, role: true }, orderBy: { jmeno: 'asc' } }),
    db.naradi.findMany({ where: { orgId, vlastnik: 'FIRMA', stav: { not: 'VYRAZENO' } }, include: naradiInclude, orderBy: { nazev: 'asc' } }),
    db.naradiProtokol.findMany({ where: { orgId, stav: 'CEKA_NA_PODPIS' }, include: protokolInclude, orderBy: { vytvoreno: 'desc' } }),
  ])
  return NextResponse.json({
    vozidla: vozidla.map(v => ({
      id: v.id, nazev: v.nazev, spz: v.spz, popis: nazevSkladu(v), ridic: v.ridic,
      cekajici: prevodky.filter(p => p.zdrojVozidloId === v.id || p.cilVozidloId === v.id).length + inventury.filter(i => i.vozidloId === v.id).length,
    })),
    prevodky: prevodky.map(serializePrevodka),
    inventury: inventury.map(i => ({
      id: i.id, vozidloId: i.vozidloId, vozidlo: nazevSkladu(i.vozidlo), provedl: i.provedl.jmeno, vytvoreno: i.vytvoreno.toISOString(),
      rozdilu: i.polozky.filter(p => Number(p.ocekavano) !== Number(p.skutecnost)).length,
    })),
    lide: lide.map(u => ({
      ...u,
      naradi: naradi.filter(n => n.drzitelId === u.id).length,
      revizeProsle: naradi.filter(n => n.drzitelId === u.id && stavRevize(n.revizeDo) === 'PROSLA').length,
    })),
    naradi: naradi.map(n => serializeNaradi(n, false, origin)),
    protokoly: protokoly.map(serializeProtokol),
  })
}
