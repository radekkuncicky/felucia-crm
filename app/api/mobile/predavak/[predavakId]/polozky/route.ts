import { NextResponse } from 'next/server'
import { orgPrisma } from '@/lib/orgPrisma'
import { getPerms, type PermUser } from '@/lib/permissions'
import { getMobileOrWebSession, requireTechnikOrAdmin, canAccessPredavak as canAccess } from '@/lib/mobile-helpers'

// POST /api/mobile/predavak/[predavakId]/polozky — přidání vlastní položky
// { nazev, mnozstvi?, jednotka? } nebo materiál z auta { productId, vozidloId, mnozstvi }
export async function POST(req: Request, { params }: { params: { predavakId: string } }) {
  const session = await getMobileOrWebSession(req)
  const authErr = requireTechnikOrAdmin(session)
  if (authErr) return authErr

  if (!(await canAccess(session!, params.predavakId))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const db = orgPrisma(session!.user.orgId)
  const predavak = await db.predavak.findFirst({ where: { id: params.predavakId, orgId: session!.user.orgId } })
  if (!predavak) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (predavak.stav !== 'ROZPRACOVAN' && predavak.stav !== 'ODMITNUTO') {
    return NextResponse.json({ error: 'Nelze přidat položku v tomto stavu' }, { status: 422 })
  }

  const { nazev, mnozstvi, jednotka, productId, vozidloId } = await req.json().catch(() => ({})) as {
    nazev?: string; mnozstvi?: number; jednotka?: string; productId?: string; vozidloId?: string
  }

  let polozka
  if (productId || vozidloId) {
    // Materiál z auta (výbava): odepíše se z auta při schválení protokolu
    const orgId = session!.user.orgId
    const vozidlo = vozidloId ? await db.vozidlo.findFirst({ where: { id: vozidloId, orgId } }) : null
    const jeSpravce = getPerms(session!.user as PermUser).sklad === 'PLNY'
    if (!vozidlo || (vozidlo.ridicId !== session!.user.id && !jeSpravce)) {
      return NextResponse.json({ error: 'Auto nenalezeno' }, { status: 404 })
    }
    const product = productId ? await db.product.findFirst({ where: { id: productId, orgId }, select: { id: true, kod: true, nazev: true, jednotka: true } }) : null
    if (!product) return NextResponse.json({ error: 'Produkt nenalezen' }, { status: 404 })
    const q = Number(mnozstvi ?? 1)
    if (!Number.isFinite(q) || q <= 0) return NextResponse.json({ error: 'Neplatné množství' }, { status: 400 })
    polozka = await db.predavakPolozka.create({
      data: {
        predavakId: params.predavakId,
        nazev: product.kod ? `${product.kod} ${product.nazev}` : product.nazev,
        planovanoMnozstvi: q,
        mnozstviPouzito: q,
        jednotka: product.jednotka,
        zahrnuto: true,
        productId: product.id,
        vozidloId: vozidlo.id,
      },
    })
  } else {
    if (!nazev?.trim()) return NextResponse.json({ error: 'Chybí název' }, { status: 400 })
    polozka = await db.predavakPolozka.create({
      data: {
        predavakId: params.predavakId,
        nazev: nazev.trim(),
        planovanoMnozstvi: mnozstvi ?? 1,
        mnozstviPouzito: mnozstvi ?? 1,
        jednotka: jednotka?.trim() || 'ks',
        zahrnuto: true,
      },
    })
  }

  return NextResponse.json({
    id: polozka.id,
    nazev: polozka.nazev,
    planovanoMnozstvi: Number(polozka.planovanoMnozstvi),
    mnozstviPouzito: Number(polozka.mnozstviPouzito),
    jednotka: polozka.jednotka,
    zahrnuto: polozka.zahrnuto,
    poznamka: polozka.poznamka,
    zAuta: Boolean(polozka.vozidloId),
  }, { status: 201 })
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 })
}
