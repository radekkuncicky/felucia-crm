import { NextResponse } from 'next/server'
import { vybavaSession, vozidloProAkci } from '@/lib/vybavaMobile'
import { readJson, vybavaChyba } from '@/lib/vybavaApi'
import { parseKm, zapsatKm } from '@/lib/vozovyPark'

export { OPTIONS } from '@/lib/vybavaMobile'

// POST /api/mobile/vybava/km — { km, vozidloId? } stav tachometru mého auta (správce i jiného)
export async function POST(req: Request) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce } = r.s
  try {
    const body = await readJson(req)
    const v = await vozidloProAkci(orgId, userId, jeSpravce, body.vozidloId)
    const km = parseKm(body.km, true)!
    await zapsatKm(orgId, v.id, km, userId, jeSpravce)
    return NextResponse.json({ ok: true, stavKm: km }, { status: 201 })
  } catch (e) {
    return vybavaChyba(e)
  }
}
