import { NextResponse } from 'next/server'
import { vybavaSession, spravceOnly } from '@/lib/vybavaMobile'
import { readJson, str, vybavaChyba } from '@/lib/vybavaApi'
import { VybavaError, vytvorNaradiProtokol } from '@/lib/vybava'

export { OPTIONS } from '@/lib/vybavaMobile'

// POST /api/mobile/vybava/protokol — správce: { typ: PREDANI|VRACENI|PREVOD, naradiIds, komuUserId?, poznamka? } → { id }
export async function POST(req: Request) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce } = r.s
  const deny = spravceOnly(jeSpravce)
  if (deny) return deny
  try {
    const body = await readJson(req)
    const typ = body.typ
    if (typ !== 'PREDANI' && typ !== 'VRACENI' && typ !== 'PREVOD') throw new VybavaError('Neznámý typ protokolu', 400)
    const naradiIds = Array.isArray(body.naradiIds) ? body.naradiIds.filter((x): x is string => typeof x === 'string') : []
    const p = await vytvorNaradiProtokol({ orgId, userId, typ, naradiIds, komuUserId: str(body.komuUserId, 40), poznamka: str(body.poznamka, 500) })
    return NextResponse.json({ id: p.id, cislo: p.cislo }, { status: 201 })
  } catch (e) {
    return vybavaChyba(e)
  }
}
