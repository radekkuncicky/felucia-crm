import { NextResponse } from 'next/server'
import { orgPrisma } from '@/lib/orgPrisma'
import { vybavaSession, spravceOnly } from '@/lib/vybavaMobile'
import { zasobaVozidla, pohybyVozidla, prevodkaInclude, serializePrevodka, nazevSkladu } from '@/lib/vybava'

export { OPTIONS } from '@/lib/vybavaMobile'

// GET /api/mobile/vybava/tym/vozidlo/[id] — správce: karta cizího auta
export async function GET(req: Request, { params }: { params: { id: string } }) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, jeSpravce } = r.s
  const deny = spravceOnly(jeSpravce)
  if (deny) return deny
  const db = orgPrisma(orgId)
  const v = await db.vozidlo.findFirst({ where: { id: params.id, orgId }, include: { ridic: { select: { id: true, jmeno: true } } } })
  if (!v) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const [zasoba, pohyby, prevodky, inventura] = await Promise.all([
    zasobaVozidla(orgId, v.id),
    pohybyVozidla(orgId, v.id, 30),
    db.prevodka.findMany({ where: { orgId, OR: [{ zdrojVozidloId: v.id }, { cilVozidloId: v.id }] }, include: prevodkaInclude, orderBy: { vytvoreno: 'desc' }, take: 15 }),
    db.skladInventura.findFirst({ where: { orgId, vozidloId: v.id }, orderBy: { vytvoreno: 'desc' }, select: { id: true, stav: true, vytvoreno: true } }),
  ])
  return NextResponse.json({
    vozidlo: { id: v.id, nazev: v.nazev, spz: v.spz, popis: nazevSkladu(v), ridic: v.ridic },
    zasoba, pohyby,
    prevodky: prevodky.map(serializePrevodka),
    inventura: inventura ? { id: inventura.id, stav: inventura.stav, vytvoreno: inventura.vytvoreno.toISOString() } : null,
  })
}
