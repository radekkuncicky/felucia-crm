import { NextResponse } from 'next/server'
import { orgPrisma } from '@/lib/orgPrisma'
import { vybavaSession } from '@/lib/vybavaMobile'
import { readJson, str, vybavaChyba, protokolInclude, serializeProtokol } from '@/lib/vybavaApi'
import { VybavaError, podepsatNaradiProtokol } from '@/lib/vybava'

export { OPTIONS } from '@/lib/vybavaMobile'

// GET /api/mobile/vybava/protokol/[id] — účastník nebo správce
export async function GET(req: Request, { params }: { params: { id: string } }) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce } = r.s
  const p = await orgPrisma(orgId).naradiProtokol.findFirst({ where: { id: params.id, orgId }, include: protokolInclude })
  if (!p || (!jeSpravce && p.odUserId !== userId && p.komuUserId !== userId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const s = serializeProtokol(p)
  return NextResponse.json({ ...s, mohuPodepsat: p.stav === 'CEKA_NA_PODPIS' && (s.podepisujeId === userId || jeSpravce) })
}

// POST /api/mobile/vybava/protokol/[id] — { podpisSvg } podpis převzetí / vrácení
// (správce může nechat podepsat kolegu přímo na svém telefonu)
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce } = r.s
  try {
    const body = await readJson(req)
    if (typeof body.podpisSvg !== 'string') throw new VybavaError('Chybí podpis')
    await podepsatNaradiProtokol({ orgId, userId, jeSpravce, protokolId: params.id, podpisSvg: body.podpisSvg, podepsal: str(body.podepsal, 120) })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return vybavaChyba(e)
  }
}
