import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { orgPrisma } from '@/lib/orgPrisma'
import { NextResponse } from 'next/server'
import { getPerms, forbidden } from '@/lib/permissions'
import { readJson, str, vybavaChyba } from '@/lib/vybavaApi'
import { VybavaError, vytvorPrevodku, vyridPrevodku, prevodkaInclude, serializePrevodka, type PolozkaVstup } from '@/lib/vybava'

// GET /api/prevodky?stav=cekajici|vse
export async function GET(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (getPerms(session.user).sklad === 'ZADNY') return forbidden()
  const { orgId } = session.user
  const cekajici = new URL(req.url).searchParams.get('stav') !== 'vse'
  const prevodky = await orgPrisma(orgId).prevodka.findMany({
    where: { orgId, ...(cekajici ? { stav: { in: ['ZADOST', 'ODESLANO'] } } : {}) },
    include: prevodkaInclude,
    orderBy: { vytvoreno: 'desc' },
    take: cekajici ? 200 : 100,
  })
  return NextResponse.json({ prevodky: prevodky.map(serializePrevodka) })
}

// POST /api/prevodky — správce: { smer: 'NALOZIT' | 'VYLOZIT', vozidloId, polozky, poznamka }
// NALOZIT = hlavní sklad → auto (hned vydáno), VYLOZIT = auto → hlavní sklad (hned přijato)
export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (getPerms(session.user).sklad !== 'PLNY') return forbidden()
  const { orgId, id: userId } = session.user
  try {
    const body = await readJson(req)
    const vozidloId = str(body.vozidloId, 40)
    if (!vozidloId) throw new VybavaError('Vyberte vozidlo')
    const polozky = (Array.isArray(body.polozky) ? body.polozky : []) as PolozkaVstup[]
    const poznamka = str(body.poznamka, 500)
    let id: string
    if (body.smer === 'VYLOZIT') {
      const pr = await vytvorPrevodku({ orgId, userId, typ: 'VRACENI', zdrojVozidloId: vozidloId, cilVozidloId: null, polozky, poznamka, upozornit: false })
      await vyridPrevodku({ orgId, userId, prevodkaId: pr.id, akce: 'PRIJMOUT' })
      id = pr.id
    } else {
      id = (await vytvorPrevodku({ orgId, userId, typ: 'NALOZENI', zdrojVozidloId: null, cilVozidloId: vozidloId, polozky, poznamka })).id
    }
    const pr = await orgPrisma(orgId).prevodka.findFirstOrThrow({ where: { id, orgId }, include: prevodkaInclude })
    return NextResponse.json({ prevodka: serializePrevodka(pr) }, { status: 201 })
  } catch (e) {
    return vybavaChyba(e)
  }
}
