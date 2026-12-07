import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { orgPrisma } from '@/lib/orgPrisma'
import { NextResponse } from 'next/server'
import { getPerms, forbidden } from '@/lib/permissions'
import { readJson, str, vybavaChyba } from '@/lib/vybavaApi'
import { VybavaError, podepsatNaradiProtokol } from '@/lib/vybava'

// POST /api/naradi/protokoly/[id] — { akce: 'PODEPSAT', podpisSvg, podepsal? } | { akce: 'ZRUSIT' }
// Na webu podepisuje správce s přebírajícím na místě (sklad PLNY).
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const jeSpravce = getPerms(session.user).sklad === 'PLNY'
  const { orgId, id: userId } = session.user
  try {
    const body = await readJson(req)
    if (body.akce === 'ZRUSIT') {
      if (!jeSpravce) return forbidden()
      const r = await orgPrisma(orgId).naradiProtokol.updateMany({ where: { id: params.id, orgId, stav: 'CEKA_NA_PODPIS' }, data: { stav: 'ZRUSENO' } })
      if (r.count !== 1) throw new VybavaError('Protokol už nejde zrušit')
      return NextResponse.json({ ok: true })
    }
    if (body.akce !== 'PODEPSAT') throw new VybavaError('Neznámá akce', 400)
    await podepsatNaradiProtokol({
      orgId, userId, jeSpravce, protokolId: params.id,
      podpisSvg: typeof body.podpisSvg === 'string' ? body.podpisSvg : '',
      podepsal: str(body.podepsal, 120),
    })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return vybavaChyba(e)
  }
}
