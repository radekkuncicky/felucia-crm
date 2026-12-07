import { NextResponse } from 'next/server'
import { orgPrisma } from '@/lib/orgPrisma'
import { vybavaSession, spravceOnly } from '@/lib/vybavaMobile'
import { readJson, str, vybavaChyba } from '@/lib/vybavaApi'
import { VybavaError, vyridPrevodku, prevodkaInclude, serializePrevodka } from '@/lib/vybava'

export { OPTIONS } from '@/lib/vybavaMobile'

// GET /api/mobile/vybava/prevodka/[id] — autor nebo správce
export async function GET(req: Request, { params }: { params: { id: string } }) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce } = r.s
  const pr = await orgPrisma(orgId).prevodka.findFirst({ where: { id: params.id, orgId }, include: prevodkaInclude })
  if (!pr || (!jeSpravce && pr.vytvorilId !== userId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json(serializePrevodka(pr))
}

// POST /api/mobile/vybava/prevodka/[id] — správce { akce: VYDAT|PRIJMOUT|ZAMITNOUT, polozky?, duvod? }
// Technik může svoji čekající žádost/vrácení zrušit: { akce: 'ZRUSIT' }
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce } = r.s
  try {
    const body = await readJson(req)
    const akce = body.akce
    if (akce === 'ZRUSIT') {
      const u = await orgPrisma(orgId).prevodka.updateMany({
        where: { id: params.id, orgId, vytvorilId: userId, stav: { in: ['ZADOST', 'ODESLANO'] } },
        data: { stav: 'ZAMITNUTO', duvodZamitnuti: 'Zrušeno autorem', vyridilId: userId, vyrizeno: new Date() },
      })
      if (u.count !== 1) throw new VybavaError('Převodku už nejde zrušit')
      return NextResponse.json({ ok: true })
    }
    const deny = spravceOnly(jeSpravce)
    if (deny) return deny
    if (akce !== 'VYDAT' && akce !== 'PRIJMOUT' && akce !== 'ZAMITNOUT') throw new VybavaError('Neznámá akce', 400)
    await vyridPrevodku({
      orgId, userId, prevodkaId: params.id, akce,
      polozky: Array.isArray(body.polozky) ? (body.polozky as { id: string; mnozstvi: number }[]) : undefined,
      duvod: str(body.duvod, 300),
    })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return vybavaChyba(e)
  }
}
