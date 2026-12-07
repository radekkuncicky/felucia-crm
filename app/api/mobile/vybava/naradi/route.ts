import { NextResponse } from 'next/server'
import { orgPrisma } from '@/lib/orgPrisma'
import { vybavaSession } from '@/lib/vybavaMobile'
import { readJson, vybavaChyba, naradiInclude, serializeNaradi } from '@/lib/vybavaApi'
import { naradiData } from '@/lib/naradiVstup'

export { OPTIONS } from '@/lib/vybavaMobile'

// POST /api/mobile/vybava/naradi — vlastní nářadí technika (jen evidence, vlastnik=TECHNIK)
export async function POST(req: Request) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, origin } = r.s
  try {
    const data = naradiData(await readJson(req), false, false)
    delete data.stav
    const n = await orgPrisma(orgId).naradi.create({
      data: { ...(data as { nazev: string }), orgId, vlastnik: 'TECHNIK', drzitelId: userId },
      include: naradiInclude,
    })
    return NextResponse.json({ naradi: serializeNaradi(n, false, origin) }, { status: 201 })
  } catch (e) {
    return vybavaChyba(e)
  }
}
