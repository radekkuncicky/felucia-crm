import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { orgPrisma } from '@/lib/orgPrisma'
import { NextResponse } from 'next/server'
import { getPerms, forbidden } from '@/lib/permissions'
import { readJson, str, vybavaChyba, serializeVozidlo } from '@/lib/vybavaApi'
import { VybavaError } from '@/lib/vybava'

// GET /api/vozidla — vozidla (sklady v autech) s řidičem a počtem čekajících převodek/inventur
export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (getPerms(session.user).sklad === 'ZADNY') return forbidden()
  const { orgId } = session.user
  const db = orgPrisma(orgId)
  const vozidla = await db.vozidlo.findMany({
    where: { orgId },
    include: { ridic: { select: { id: true, jmeno: true } } },
    orderBy: [{ aktivni: 'desc' }, { nazev: 'asc' }],
  })
  const [prevodky, inventury] = await Promise.all([
    db.prevodka.findMany({ where: { orgId, stav: { in: ['ZADOST', 'ODESLANO'] } }, select: { zdrojVozidloId: true, cilVozidloId: true } }),
    db.skladInventura.findMany({ where: { orgId, stav: 'ODESLANA' }, select: { vozidloId: true } }),
  ])
  return NextResponse.json({
    vozidla: vozidla.map(v => ({
      ...serializeVozidlo(v),
      cekajici: prevodky.filter(p => p.zdrojVozidloId === v.id || p.cilVozidloId === v.id).length
        + inventury.filter(i => i.vozidloId === v.id).length,
    })),
  })
}

// POST /api/vozidla — nové vozidlo (sklad PLNY)
export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (getPerms(session.user).sklad !== 'PLNY') return forbidden()
  const { orgId } = session.user
  const db = orgPrisma(orgId)
  try {
    const body = await readJson(req)
    const nazev = str(body.nazev, 80)
    if (!nazev) throw new VybavaError('Vyplňte název vozidla')
    const ridicId = str(body.ridicId, 40)
    if (ridicId && !(await db.user.findFirst({ where: { id: ridicId, orgId }, select: { id: true } }))) throw new VybavaError('Řidič nenalezen', 404)
    const v = await db.vozidlo.create({
      data: { orgId, nazev, spz: str(body.spz, 20)?.toUpperCase() ?? null, ridicId, poznamka: str(body.poznamka, 500) },
      include: { ridic: { select: { id: true, jmeno: true } } },
    })
    return NextResponse.json({ vozidlo: serializeVozidlo(v) }, { status: 201 })
  } catch (e) {
    return vybavaChyba(e)
  }
}
