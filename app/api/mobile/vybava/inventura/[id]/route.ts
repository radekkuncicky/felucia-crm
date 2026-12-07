import { NextResponse } from 'next/server'
import { orgPrisma } from '@/lib/orgPrisma'
import { vybavaSession, spravceOnly } from '@/lib/vybavaMobile'
import { readJson, str, vybavaChyba } from '@/lib/vybavaApi'
import { vyridInventuru, DUVOD_LABEL, nazevSkladu } from '@/lib/vybava'

export { OPTIONS } from '@/lib/vybavaMobile'

// GET /api/mobile/vybava/inventura/[id] — detail (autor nebo správce)
export async function GET(req: Request, { params }: { params: { id: string } }) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce } = r.s
  const inv = await orgPrisma(orgId).skladInventura.findFirst({
    where: { id: params.id, orgId },
    include: { polozky: true, provedl: { select: { jmeno: true } }, vozidlo: { select: { nazev: true, spz: true } } },
  })
  if (!inv || (!jeSpravce && inv.provedlId !== userId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json({
    id: inv.id, stav: inv.stav, poznamka: inv.poznamka, vytvoreno: inv.vytvoreno.toISOString(),
    provedl: inv.provedl.jmeno, vozidlo: nazevSkladu(inv.vozidlo),
    polozky: inv.polozky.map(p => ({
      id: p.id, nazev: p.nazev, jednotka: p.jednotka, ocekavano: Number(p.ocekavano), skutecnost: Number(p.skutecnost),
      rozdil: Math.round((Number(p.skutecnost) - Number(p.ocekavano)) * 1000) / 1000,
      duvod: p.duvod ? DUVOD_LABEL[p.duvod] : null, poznamka: p.poznamka,
    })),
  })
}

// POST /api/mobile/vybava/inventura/[id] — správce { schvalit: boolean, poznamka? }
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce } = r.s
  const deny = spravceOnly(jeSpravce)
  if (deny) return deny
  try {
    const body = await readJson(req)
    await vyridInventuru({ orgId, userId, inventuraId: params.id, schvalit: body.schvalit === true, poznamka: str(body.poznamka, 500) })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return vybavaChyba(e)
  }
}
