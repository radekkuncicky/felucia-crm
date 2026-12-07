import { NextResponse } from 'next/server'
import { vybavaSession, vozidloProAkci } from '@/lib/vybavaMobile'
import { readJson, str, vybavaChyba } from '@/lib/vybavaApi'
import { vytvorPrevodku, type PolozkaVstup } from '@/lib/vybava'

export { OPTIONS } from '@/lib/vybavaMobile'

// POST /api/mobile/vybava/zadost — žádost o doplnění auta z hlavního skladu { polozky: [{productId, mnozstvi}], poznamka? }
export async function POST(req: Request) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce } = r.s
  try {
    const body = await readJson(req)
    const v = await vozidloProAkci(orgId, userId, jeSpravce, body.vozidloId)
    const polozky = (Array.isArray(body.polozky) ? body.polozky : []) as PolozkaVstup[]
    const poznamka = str(body.poznamka, 500)
    await vytvorPrevodku({ orgId, userId, typ: 'ZADOST', zdrojVozidloId: null, cilVozidloId: v.id, polozky, poznamka })
    return NextResponse.json({ ok: true }, { status: 201 })
  } catch (e) {
    return vybavaChyba(e)
  }
}
