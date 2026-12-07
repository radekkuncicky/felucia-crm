import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { NextResponse } from 'next/server'
import { getPerms, forbidden } from '@/lib/permissions'
import { readJson, vybavaChyba } from '@/lib/vybavaApi'
import { parseKm, zapsatKm } from '@/lib/vozovyPark'

// POST /api/vozidla/[id]/km — zápis stavu tachometru z kanceláře (sklad PLNY, smí i opravit dolů)
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (getPerms(session.user).sklad !== 'PLNY') return forbidden()
  try {
    const body = await readJson(req)
    const km = parseKm(body.km, true)!
    const z = await zapsatKm(session.user.orgId, params.id, km, session.user.id, true)
    return NextResponse.json({ ok: true, id: z.id }, { status: 201 })
  } catch (e) {
    return vybavaChyba(e)
  }
}
