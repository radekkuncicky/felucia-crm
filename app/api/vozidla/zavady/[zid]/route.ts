import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { orgPrisma } from '@/lib/orgPrisma'
import { NextResponse } from 'next/server'
import { getPerms, forbidden } from '@/lib/permissions'
import { readJson, str, vybavaChyba } from '@/lib/vybavaApi'
import { VybavaError } from '@/lib/vybava'

// PATCH /api/vozidla/zavady/[zid] — { vyresit: true, reseni } nebo { vyresit: false } (znovu otevřít) — sklad PLNY
export async function PATCH(req: Request, { params }: { params: { zid: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (getPerms(session.user).sklad !== 'PLNY') return forbidden()
  const { orgId } = session.user
  const db = orgPrisma(orgId)
  try {
    const z = await db.vozidloZavada.findFirst({ where: { id: params.zid, orgId } })
    if (!z) throw new VybavaError('Závada nenalezena', 404)
    const body = await readJson(req)
    const vyresit = body.vyresit !== false
    await db.vozidloZavada.update({
      where: { id: z.id },
      data: vyresit
        ? { stav: 'VYRESENA', reseni: str(body.reseni, 500), vyresilId: session.user.id, vyreseno: new Date() }
        : { stav: 'OTEVRENA', reseni: null, vyresilId: null, vyreseno: null },
    })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return vybavaChyba(e)
  }
}
