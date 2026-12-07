import { NextResponse } from 'next/server'
import { getMobileOrWebSession } from '@/lib/mobile-helpers'
import { getPerms } from '@/lib/permissions'
import { orgPrisma } from '@/lib/orgPrisma'
import { prisma } from '@/lib/prisma'
import { renderNaradiProtokol, verifyNaradiPdf } from '@/lib/naradiProtokolPdf'

// GET /api/naradi/protokoly/[id]/pdf — PDF protokolu (správce skladu nebo účastník protokolu)
// Web: session. Appka: podepsaný odkaz z /api/mobile/vybava/protokol/[id]/pdf-odkaz (?u=&exp=&sig=).
export async function GET(req: Request, { params }: { params: { id: string } }) {
  const sp = new URL(req.url).searchParams
  if (sp.get('sig')) {
    if (!verifyNaradiPdf(sp.get('u'), params.id, sp.get('exp'), sp.get('sig'))) {
      return NextResponse.json({ error: 'Odkaz vypršel — otevři PDF znovu z aplikace' }, { status: 403 })
    }
    // org se zjišťuje z uživatele, kterého podpis váže → bare prisma jen na lookup
    const u = await prisma.user.findUnique({ where: { id: sp.get('u')! }, select: { orgId: true, aktivni: true, organization: { select: { plan: true } } } })
    if (!u?.aktivni) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return pdfResponse(u.orgId, u.organization.plan, params.id, true)
  }
  const session = await getMobileOrWebSession(req)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { orgId, id: userId, plan } = session.user
  const p = await orgPrisma(orgId).naradiProtokol.findFirst({ where: { id: params.id, orgId }, select: { odUserId: true, komuUserId: true } })
  if (!p) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (getPerms(session.user).sklad === 'ZADNY' && p.odUserId !== userId && p.komuUserId !== userId) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  return pdfResponse(orgId, plan, params.id, sp.get('inline') === '1')
}

async function pdfResponse(orgId: string, plan: string, protokolId: string, inline: boolean) {
  try {
    const res = await renderNaradiProtokol(orgId, plan, protokolId)
    if (!res) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return new Response(res.pdf as unknown as BodyInit, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${res.filename}"`,
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (err) {
    console.error('Protokol nářadí PDF error:', err)
    return NextResponse.json({ error: 'Chyba při generování PDF.' }, { status: 500 })
  }
}
