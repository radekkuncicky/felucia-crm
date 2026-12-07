import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { orgPrisma } from '@/lib/orgPrisma'
import { NextResponse } from 'next/server'
import { getPerms, forbidden } from '@/lib/permissions'
import { readJson, str, vybavaChyba, protokolInclude, serializeProtokol } from '@/lib/vybavaApi'
import { VybavaError, vytvorNaradiProtokol } from '@/lib/vybava'

// POST /api/naradi/protokoly — { typ: PREDANI|VRACENI|PREVOD, naradiIds, komuUserId?, poznamka? } (sklad PLNY)
export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (getPerms(session.user).sklad !== 'PLNY') return forbidden()
  const { orgId, id: userId } = session.user
  try {
    const body = await readJson(req)
    const typ = body.typ
    if (typ !== 'PREDANI' && typ !== 'VRACENI' && typ !== 'PREVOD') throw new VybavaError('Neznámý typ protokolu', 400)
    const naradiIds = Array.isArray(body.naradiIds) ? body.naradiIds.filter((x): x is string => typeof x === 'string') : []
    const p = await vytvorNaradiProtokol({ orgId, userId, typ, naradiIds, komuUserId: str(body.komuUserId, 40), poznamka: str(body.poznamka, 500) })
    const full = await orgPrisma(orgId).naradiProtokol.findFirstOrThrow({ where: { id: p.id, orgId }, include: protokolInclude })
    return NextResponse.json({ protokol: serializeProtokol(full) }, { status: 201 })
  } catch (e) {
    return vybavaChyba(e)
  }
}
