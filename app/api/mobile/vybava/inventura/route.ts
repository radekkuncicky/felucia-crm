import { NextResponse } from 'next/server'
import type { InventuraDuvod } from '@prisma/client'
import { vybavaSession, vozidloProAkci } from '@/lib/vybavaMobile'
import { readJson, str, vybavaChyba } from '@/lib/vybavaApi'
import { odesliInventuru, VybavaError } from '@/lib/vybava'

export { OPTIONS } from '@/lib/vybavaMobile'

const DUVODY: InventuraDuvod[] = ['ZTRATA', 'DROBNY_MATERIAL', 'POSKOZENI', 'JINE']

// POST /api/mobile/vybava/inventura — { polozky: [{productId, skutecnost, duvod?, poznamka?}], poznamka? }
// Položky, které technik nezmění, se berou jako sedí. Rozdíly schvaluje správce.
export async function POST(req: Request) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce } = r.s
  try {
    const body = await readJson(req)
    const v = await vozidloProAkci(orgId, userId, jeSpravce, body.vozidloId)
    const raw = Array.isArray(body.polozky) ? (body.polozky as Record<string, unknown>[]) : []
    const polozky = raw.map(p => {
      if (typeof p.productId !== 'string') throw new VybavaError('Neplatná položka', 400)
      const duvod = p.duvod == null ? null : (p.duvod as InventuraDuvod)
      if (duvod && !DUVODY.includes(duvod)) throw new VybavaError('Neplatný důvod', 400)
      return { productId: p.productId, skutecnost: Number(p.skutecnost), duvod, poznamka: str(p.poznamka, 300) }
    })
    const res = await odesliInventuru({ orgId, userId, vozidloId: v.id, polozky, poznamka: str(body.poznamka, 500) })
    return NextResponse.json(res, { status: 201 })
  } catch (e) {
    return vybavaChyba(e)
  }
}
