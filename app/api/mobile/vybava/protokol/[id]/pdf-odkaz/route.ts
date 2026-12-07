import { NextResponse } from 'next/server'
import { orgPrisma } from '@/lib/orgPrisma'
import { vybavaSession } from '@/lib/vybavaMobile'
import { signNaradiPdfUrl } from '@/lib/naradiProtokolPdf'

export { OPTIONS } from '@/lib/vybavaMobile'

// POST /api/mobile/vybava/protokol/[id]/pdf-odkaz → { url } (relativní, 10 min) — appka otevře v prohlížeči
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce } = r.s
  const p = await orgPrisma(orgId).naradiProtokol.findFirst({ where: { id: params.id, orgId }, select: { id: true, odUserId: true, komuUserId: true } })
  if (!p || (!jeSpravce && p.odUserId !== userId && p.komuUserId !== userId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json({ url: signNaradiPdfUrl(userId, p.id) })
}
