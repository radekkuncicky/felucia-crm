import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { NextResponse } from 'next/server'
import { getPerms, forbidden } from '@/lib/permissions'
import { readJson, str, vybavaChyba } from '@/lib/vybavaApi'
import { vyridInventuru } from '@/lib/vybava'

// POST /api/inventury/[id] — { schvalit: boolean, poznamka? } (sklad PLNY)
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (getPerms(session.user).sklad !== 'PLNY') return forbidden()
  const { orgId, id: userId } = session.user
  try {
    const body = await readJson(req)
    await vyridInventuru({ orgId, userId, inventuraId: params.id, schvalit: body.schvalit === true, poznamka: str(body.poznamka, 500) })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return vybavaChyba(e)
  }
}
