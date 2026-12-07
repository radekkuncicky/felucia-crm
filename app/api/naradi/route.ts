import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { orgPrisma } from '@/lib/orgPrisma'
import { NextResponse } from 'next/server'
import { getPerms, forbidden } from '@/lib/permissions'
import { readJson, vybavaChyba, naradiInclude, serializeNaradi, protokolInclude, serializeProtokol } from '@/lib/vybavaApi'
import { naradiData } from '@/lib/naradiVstup'

// GET /api/naradi — veškeré nářadí firmy (firemní i vlastní techniků) + protokoly čekající na podpis
export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const perms = getPerms(session.user)
  if (perms.sklad === 'ZADNY') return forbidden()
  const { orgId } = session.user
  const db = orgPrisma(orgId)
  const [naradi, cekajici] = await Promise.all([
    db.naradi.findMany({ where: { orgId }, include: naradiInclude, orderBy: [{ nazev: 'asc' }] }),
    db.naradiProtokol.findMany({ where: { orgId, stav: 'CEKA_NA_PODPIS' }, include: protokolInclude, orderBy: { vytvoreno: 'desc' } }),
  ])
  return NextResponse.json({
    naradi: naradi.map(n => serializeNaradi(n, perms.financeNakupky)),
    cekajici: cekajici.map(serializeProtokol),
  })
}

// POST /api/naradi — nové firemní nářadí (sklad PLNY)
export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const perms = getPerms(session.user)
  if (perms.sklad !== 'PLNY') return forbidden()
  const { orgId } = session.user
  try {
    const body = await readJson(req)
    const data = naradiData(body, false, perms.financeNakupky)
    const n = await orgPrisma(orgId).naradi.create({
      data: { ...(data as { nazev: string }), orgId, vlastnik: 'FIRMA' },
      include: naradiInclude,
    })
    return NextResponse.json({ naradi: serializeNaradi(n, perms.financeNakupky) }, { status: 201 })
  } catch (e) {
    return vybavaChyba(e)
  }
}
