import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { orgPrisma } from '@/lib/orgPrisma'
import { NextResponse } from 'next/server'
import { getPerms, forbidden } from '@/lib/permissions'
import { readJson, str, vybavaChyba, serializeVozidlo } from '@/lib/vybavaApi'
import { VybavaError, zasobaVozidla, pohybyVozidla, prevodkaInclude, serializePrevodka, DUVOD_LABEL } from '@/lib/vybava'

// GET /api/vozidla/[id] — karta auta: zásoba, pohyby, převodky, inventury
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (getPerms(session.user).sklad === 'ZADNY') return forbidden()
  const { orgId } = session.user
  const db = orgPrisma(orgId)
  const v = await db.vozidlo.findFirst({ where: { id: params.id, orgId }, include: { ridic: { select: { id: true, jmeno: true } } } })
  if (!v) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const [zasoba, pohyby, prevodky, inventury] = await Promise.all([
    zasobaVozidla(orgId, v.id),
    pohybyVozidla(orgId, v.id, 100),
    db.prevodka.findMany({
      where: { orgId, OR: [{ zdrojVozidloId: v.id }, { cilVozidloId: v.id }] },
      include: prevodkaInclude, orderBy: { vytvoreno: 'desc' }, take: 30,
    }),
    db.skladInventura.findMany({
      where: { orgId, vozidloId: v.id },
      include: { polozky: true, provedl: { select: { jmeno: true } }, schvalil: { select: { jmeno: true } } },
      orderBy: { vytvoreno: 'desc' }, take: 10,
    }),
  ])
  return NextResponse.json({
    vozidlo: serializeVozidlo(v),
    zasoba,
    pohyby,
    prevodky: prevodky.map(serializePrevodka),
    inventury: inventury.map(i => ({
      id: i.id, stav: i.stav, poznamka: i.poznamka, vytvoreno: i.vytvoreno.toISOString(),
      provedl: i.provedl.jmeno, schvalil: i.schvalil?.jmeno ?? null,
      polozky: i.polozky.map(p => ({
        id: p.id, nazev: p.nazev, jednotka: p.jednotka, ocekavano: Number(p.ocekavano), skutecnost: Number(p.skutecnost),
        rozdil: Math.round((Number(p.skutecnost) - Number(p.ocekavano)) * 1000) / 1000,
        duvod: p.duvod ? DUVOD_LABEL[p.duvod] : null, poznamka: p.poznamka,
      })),
    })),
  })
}

// PATCH /api/vozidla/[id] — název, SPZ, řidič, aktivní (sklad PLNY)
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (getPerms(session.user).sklad !== 'PLNY') return forbidden()
  const { orgId } = session.user
  const db = orgPrisma(orgId)
  try {
    const v = await db.vozidlo.findFirst({ where: { id: params.id, orgId } })
    if (!v) throw new VybavaError('Vozidlo nenalezeno', 404)
    const body = await readJson(req)
    const data: Record<string, unknown> = {}
    if ('nazev' in body) {
      const nazev = str(body.nazev, 80)
      if (!nazev) throw new VybavaError('Vyplňte název vozidla')
      data.nazev = nazev
    }
    if ('spz' in body) data.spz = str(body.spz, 20)?.toUpperCase() ?? null
    if ('poznamka' in body) data.poznamka = str(body.poznamka, 500)
    if ('aktivni' in body) data.aktivni = Boolean(body.aktivni)
    if ('ridicId' in body) {
      const ridicId = str(body.ridicId, 40)
      if (ridicId && !(await db.user.findFirst({ where: { id: ridicId, orgId }, select: { id: true } }))) throw new VybavaError('Řidič nenalezen', 404)
      data.ridicId = ridicId
    }
    const u = await db.vozidlo.update({ where: { id: v.id }, data, include: { ridic: { select: { id: true, jmeno: true } } } })
    return NextResponse.json({ vozidlo: serializeVozidlo(u) })
  } catch (e) {
    return vybavaChyba(e)
  }
}

// DELETE /api/vozidla/[id] — smazat jen bez historie, jinak vyřadit (aktivni=false)
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (getPerms(session.user).sklad !== 'PLNY') return forbidden()
  const { orgId } = session.user
  const db = orgPrisma(orgId)
  const v = await db.vozidlo.findFirst({ where: { id: params.id, orgId } })
  if (!v) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const [pohybu, prevodek, inventur] = await Promise.all([
    db.skladPohyb.count({ where: { orgId, vozidloId: v.id } }),
    db.prevodka.count({ where: { orgId, OR: [{ zdrojVozidloId: v.id }, { cilVozidloId: v.id }] } }),
    db.skladInventura.count({ where: { orgId, vozidloId: v.id } }),
  ])
  if (pohybu + prevodek + inventur > 0) {
    await db.vozidlo.update({ where: { id: v.id }, data: { aktivni: false, ridicId: null } })
    return NextResponse.json({ ok: true, vyrazeno: true })
  }
  await db.vozidlo.delete({ where: { id: v.id } })
  return NextResponse.json({ ok: true })
}
