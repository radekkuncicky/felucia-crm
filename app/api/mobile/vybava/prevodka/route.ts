import { NextResponse } from 'next/server'
import { vybavaSession, spravceOnly } from '@/lib/vybavaMobile'
import { readJson, str, vybavaChyba } from '@/lib/vybavaApi'
import { VybavaError, vytvorPrevodku, vyridPrevodku, type PolozkaVstup } from '@/lib/vybava'

export { OPTIONS } from '@/lib/vybavaMobile'

// POST /api/mobile/vybava/prevodka — správce: { smer: 'NALOZIT' | 'VYLOZIT', vozidloId, polozky, poznamka? }
export async function POST(req: Request) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce } = r.s
  const deny = spravceOnly(jeSpravce)
  if (deny) return deny
  try {
    const body = await readJson(req)
    const vozidloId = str(body.vozidloId, 40)
    if (!vozidloId) throw new VybavaError('Vyberte auto')
    const polozky = (Array.isArray(body.polozky) ? body.polozky : []) as PolozkaVstup[]
    const poznamka = str(body.poznamka, 500)
    if (body.smer === 'VYLOZIT') {
      const pr = await vytvorPrevodku({ orgId, userId, typ: 'VRACENI', zdrojVozidloId: vozidloId, cilVozidloId: null, polozky, poznamka, upozornit: false })
      await vyridPrevodku({ orgId, userId, prevodkaId: pr.id, akce: 'PRIJMOUT' })
      return NextResponse.json({ id: pr.id, cislo: pr.cislo }, { status: 201 })
    }
    const pr = await vytvorPrevodku({ orgId, userId, typ: 'NALOZENI', zdrojVozidloId: null, cilVozidloId: vozidloId, polozky, poznamka })
    return NextResponse.json({ id: pr.id, cislo: pr.cislo }, { status: 201 })
  } catch (e) {
    return vybavaChyba(e)
  }
}
