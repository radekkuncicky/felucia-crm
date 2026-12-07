import { NextResponse } from 'next/server'
import { orgPrisma } from '@/lib/orgPrisma'
import { vybavaSession } from '@/lib/vybavaMobile'
import { readJson, vybavaChyba, naradiInclude, serializeNaradi, protokolInclude, serializeProtokol } from '@/lib/vybavaApi'
import { naradiData } from '@/lib/naradiVstup'
import { VybavaError } from '@/lib/vybava'

export { OPTIONS } from '@/lib/vybavaMobile'

/** Technik vidí svoje nářadí; správce všechno. Upravovat smí technik jen vlastní (vlastnik=TECHNIK). */
async function nacti(orgId: string, id: string, userId: string, jeSpravce: boolean) {
  const n = await orgPrisma(orgId).naradi.findFirst({ where: { id, orgId }, include: naradiInclude })
  if (!n || (!jeSpravce && n.drzitelId !== userId)) throw new VybavaError('Nářadí nenalezeno', 404)
  return n
}

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce, origin } = r.s
  try {
    const n = await nacti(orgId, params.id, userId, jeSpravce)
    const protokoly = n.vlastnik === 'FIRMA'
      ? await orgPrisma(orgId).naradiProtokol.findMany({
          where: { orgId, polozky: { some: { naradiId: n.id } }, stav: { not: 'ZRUSENO' } },
          include: protokolInclude, orderBy: { vytvoreno: 'desc' }, take: 20,
        })
      : []
    return NextResponse.json({ naradi: serializeNaradi(n, false, origin), protokoly: protokoly.map(serializeProtokol) })
  } catch (e) {
    return vybavaChyba(e)
  }
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce, origin } = r.s
  try {
    const n = await nacti(orgId, params.id, userId, jeSpravce)
    if (n.vlastnik === 'FIRMA' && !jeSpravce) throw new VybavaError('Firemní nářadí upravuje vedoucí', 403)
    const data = naradiData(await readJson(req), true, false)
    const u = await orgPrisma(orgId).naradi.update({ where: { id: n.id }, data, include: naradiInclude })
    return NextResponse.json({ naradi: serializeNaradi(u, false, origin) })
  } catch (e) {
    return vybavaChyba(e)
  }
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce } = r.s
  try {
    const n = await nacti(orgId, params.id, userId, jeSpravce)
    if (n.vlastnik !== 'TECHNIK') throw new VybavaError('Firemní nářadí se vrací protokolem', 403)
    await orgPrisma(orgId).naradi.delete({ where: { id: n.id } })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return vybavaChyba(e)
  }
}
