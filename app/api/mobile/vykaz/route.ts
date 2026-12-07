import { NextResponse } from 'next/server'
import { orgPrisma } from '@/lib/orgPrisma'
import {
  getMobileOrWebSession, requireTechnikOrAdmin, canAccessZakazka, canAccessServisniZakazka, type MobileSession,
} from '@/lib/mobile-helpers'
import { getPerms } from '@/lib/permissions'
import { VYKAZ_INCLUDE, parseVykazVstup, serializeZaznam } from '@/lib/vykazPrace'

/**
 * Cíl záznamu: právě jedno z zakazkaId / servisniZakazkaId. Od 2026-12-07 jde zapsat na
 * KTEROUKOLI zakázku/servis firmy (technik zapomněl, pomáhal kolegovi…) — když na ní uživatel
 * není přidělený, záznam dostane `mimoPrideleni` a manažer to vidí na webu. Vrací se jen
 * vlastní záznamy, takže čtení cizí zakázky přes GET nic neprozradí.
 */
async function resolveCil(
  session: MobileSession, zakazkaId: unknown, servisniZakazkaId: unknown,
): Promise<{ zakazkaId: string | null; servisniZakazkaId: string | null; mimoPrideleni: boolean } | NextResponse> {
  const z = typeof zakazkaId === 'string' && zakazkaId ? zakazkaId : null
  const s = typeof servisniZakazkaId === 'string' && servisniZakazkaId ? servisniZakazkaId : null
  if (!!z === !!s) return NextResponse.json({ error: 'Zadej zakázku nebo servisní výjezd' }, { status: 400 })
  const { orgId } = session.user
  const perms = getPerms(session.user)
  const db = orgPrisma(orgId)
  if (z) {
    if (perms.zakazky === 'ZADNE') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    const existuje = await db.zakazka.findFirst({ where: { id: z, orgId }, select: { id: true } })
    if (!existuje) return NextResponse.json({ error: 'Zakázka nenalezena' }, { status: 404 })
    return { zakazkaId: z, servisniZakazkaId: null, mimoPrideleni: !(await canAccessZakazka(session, z)) }
  }
  if (perms.servis === 'ZADNY') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const existuje = await db.servisniZakazka.findFirst({ where: { id: s!, orgId }, select: { id: true } })
  if (!existuje) return NextResponse.json({ error: 'Servisní výjezd nenalezen' }, { status: 404 })
  return { zakazkaId: null, servisniZakazkaId: s, mimoPrideleni: !(await canAccessServisniZakazka(session, s!)) }
}

// GET /api/mobile/vykaz?zakazkaId=… | ?servisniZakazkaId=… — moje záznamy na zakázce
export async function GET(req: Request) {
  const session = await getMobileOrWebSession(req)
  const authErr = requireTechnikOrAdmin(session)
  if (authErr) return authErr

  const sp = new URL(req.url).searchParams
  const cil = await resolveCil(session!, sp.get('zakazkaId'), sp.get('servisniZakazkaId'))
  if (cil instanceof NextResponse) return cil

  const { orgId, id: userId } = session!.user
  const db = orgPrisma(orgId)
  const [zaznamy, user] = await Promise.all([
    db.vykazPrace.findMany({
      where: { orgId, userId, ...(cil.zakazkaId ? { zakazkaId: cil.zakazkaId } : { servisniZakazkaId: cil.servisniZakazkaId }) },
      include: VYKAZ_INCLUDE,
      orderBy: [{ datum: 'desc' }, { vytvoreno: 'desc' }],
    }),
    db.user.findFirst({ where: { id: userId, orgId }, select: { sazbaHodina: true, sazbaKm: true } }),
  ])

  return NextResponse.json({
    zaznamy: zaznamy.map(serializeZaznam),
    sazby: {
      sazbaHodina: user?.sazbaHodina == null ? null : Number(user.sazbaHodina),
      sazbaKm: user?.sazbaKm == null ? null : Number(user.sazbaKm),
    },
  })
}

// POST /api/mobile/vykaz — nový výjezd (hodiny+km) nebo položka (popis+částka)
export async function POST(req: Request) {
  const session = await getMobileOrWebSession(req)
  const authErr = requireTechnikOrAdmin(session)
  if (authErr) return authErr

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })

  const cil = await resolveCil(session!, body.zakazkaId, body.servisniZakazkaId)
  if (cil instanceof NextResponse) return cil

  const vstup = parseVykazVstup(body)
  if (typeof vstup === 'string') return NextResponse.json({ error: vstup }, { status: 400 })

  const { orgId, id: userId } = session!.user
  const db = orgPrisma(orgId)

  // snapshot sazby z doby zápisu; bez sazby záznam projde („čeká na sazbu“) a doplní se, až ji firma nastaví
  let sazbaHodina: number | null = null
  let sazbaKm: number | null = null
  if (vstup.typ === 'VYJEZD') {
    const user = await db.user.findFirst({ where: { id: userId, orgId }, select: { sazbaHodina: true, sazbaKm: true } })
    sazbaHodina = user?.sazbaHodina == null ? null : Number(user.sazbaHodina)
    sazbaKm = user?.sazbaKm == null ? null : Number(user.sazbaKm)
  }

  const zaznam = await db.vykazPrace.create({
    data: {
      orgId, userId,
      zakazkaId: cil.zakazkaId, servisniZakazkaId: cil.servisniZakazkaId, mimoPrideleni: cil.mimoPrideleni,
      typ: vstup.typ, datum: vstup.datum, hodiny: vstup.hodiny, km: vstup.km,
      sazbaHodina, sazbaKm, popis: vstup.popis, castka: vstup.castka, poznamka: vstup.poznamka,
    },
    include: VYKAZ_INCLUDE,
  })
  return NextResponse.json(serializeZaznam(zaznam), { status: 201 })
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 })
}
