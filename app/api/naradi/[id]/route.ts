import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { orgPrisma } from '@/lib/orgPrisma'
import { NextResponse } from 'next/server'
import { getPerms, forbidden } from '@/lib/permissions'
import { readJson, vybavaChyba, naradiInclude, serializeNaradi, protokolInclude, serializeProtokol } from '@/lib/vybavaApi'
import { naradiData } from '@/lib/naradiVstup'
import { VybavaError } from '@/lib/vybava'

// GET /api/naradi/[id] — detail s historií protokolů
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const perms = getPerms(session.user)
  if (perms.sklad === 'ZADNY') return forbidden()
  const { orgId } = session.user
  const db = orgPrisma(orgId)
  const n = await db.naradi.findFirst({ where: { id: params.id, orgId }, include: naradiInclude })
  if (!n) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const protokoly = await db.naradiProtokol.findMany({
    where: { orgId, polozky: { some: { naradiId: n.id } } },
    include: protokolInclude,
    orderBy: { vytvoreno: 'desc' },
  })
  return NextResponse.json({ naradi: serializeNaradi(n, perms.financeNakupky), protokoly: protokoly.map(serializeProtokol) })
}

// PATCH /api/naradi/[id] (sklad PLNY)
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const perms = getPerms(session.user)
  if (perms.sklad !== 'PLNY') return forbidden()
  const { orgId } = session.user
  const db = orgPrisma(orgId)
  try {
    const n = await db.naradi.findFirst({ where: { id: params.id, orgId } })
    if (!n) throw new VybavaError('Nářadí nenalezeno', 404)
    const data = naradiData(await readJson(req), true, perms.financeNakupky)
    const u = await db.naradi.update({ where: { id: n.id }, data, include: naradiInclude })
    return NextResponse.json({ naradi: serializeNaradi(u, perms.financeNakupky) })
  } catch (e) {
    return vybavaChyba(e)
  }
}

// DELETE /api/naradi/[id] — s historií protokolů jen vyřadit
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (getPerms(session.user).sklad !== 'PLNY') return forbidden()
  const { orgId } = session.user
  const db = orgPrisma(orgId)
  const n = await db.naradi.findFirst({ where: { id: params.id, orgId } })
  if (!n) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (await db.naradiProtokolPolozka.count({ where: { orgId, naradiId: n.id } })) {
    await db.naradi.update({ where: { id: n.id }, data: { stav: 'VYRAZENO' } })
    return NextResponse.json({ ok: true, vyrazeno: true })
  }
  await db.naradi.delete({ where: { id: n.id } })
  return NextResponse.json({ ok: true })
}
