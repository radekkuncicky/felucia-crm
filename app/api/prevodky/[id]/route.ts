import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { orgPrisma } from '@/lib/orgPrisma'
import { NextResponse } from 'next/server'
import { getPerms, forbidden } from '@/lib/permissions'
import { readJson, str, vybavaChyba } from '@/lib/vybavaApi'
import { VybavaError, vyridPrevodku, prevodkaInclude, serializePrevodka } from '@/lib/vybava'

// POST /api/prevodky/[id] — { akce: 'VYDAT' | 'PRIJMOUT' | 'ZAMITNOUT', polozky?: [{id, mnozstvi}], duvod? }
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (getPerms(session.user).sklad !== 'PLNY') return forbidden()
  const { orgId, id: userId } = session.user
  try {
    const body = await readJson(req)
    const akce = body.akce
    if (akce !== 'VYDAT' && akce !== 'PRIJMOUT' && akce !== 'ZAMITNOUT') throw new VybavaError('Neznámá akce', 400)
    await vyridPrevodku({
      orgId, userId, prevodkaId: params.id, akce,
      polozky: Array.isArray(body.polozky) ? (body.polozky as { id: string; mnozstvi: number }[]) : undefined,
      duvod: str(body.duvod, 300),
    })
    const pr = await orgPrisma(orgId).prevodka.findFirstOrThrow({ where: { id: params.id, orgId }, include: prevodkaInclude })
    return NextResponse.json({ prevodka: serializePrevodka(pr) })
  } catch (e) {
    return vybavaChyba(e)
  }
}
