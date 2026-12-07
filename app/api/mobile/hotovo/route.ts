import { NextResponse } from 'next/server'
import { orgPrisma } from '@/lib/orgPrisma'
import { servisScopeWhere, zakazkyScopeWhere } from '@/lib/permissions'
import { getPlanLimits } from '@/lib/planLimits'
import {
  getMobileOrWebSession, requireTechnikOrAdmin, klientAdresa, toAbsoluteUrl,
  archivZakazekWhere, archivServisuWhere,
} from '@/lib/mobile-helpers'
import { najdiKlientIds, najdiIdsBezDiakritiky } from '@/lib/clientSearch'

/**
 * GET /api/mobile/hotovo?typ=zakazka|servis&q=&page=&moje=1 — karta „Hotovo“ v appce Felucia Tech
 * (2026-12-07): dokončené zakázky / servisy CELÉ firmy, jen ke čtení (detail vrací jenCteni).
 * `moje=1` = jen ty, na kterých byl uživatel přidělený. Ceny se nevracejí.
 */
export async function GET(req: Request) {
  const host = req.headers.get('host') ?? ''
  const proto = req.headers.get('x-forwarded-proto') ?? 'https'
  const origin = host ? `${proto}://${host}` : new URL(req.url).origin

  const session = await getMobileOrWebSession(req)
  const authErr = requireTechnikOrAdmin(session)
  if (authErr) return authErr

  const { id: userId, orgId, perms, plan } = session!.user
  const db = orgPrisma(orgId)
  const url = new URL(req.url)
  const typ = url.searchParams.get('typ') === 'servis' ? 'servis' : 'zakazka'
  const page = Math.max(1, parseInt(url.searchParams.get('page') ?? '1') || 1)
  const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get('limit') ?? '20') || 20))
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100)
  const jenMoje = url.searchParams.get('moje') === '1'
  const skip = (page - 1) * limit

  if (typ === 'zakazka') {
    const archiv = archivZakazekWhere(session!)
    const mojeScope = zakazkyScopeWhere(perms, userId)
    if (!archiv || mojeScope === null) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    // „moje“ = přidělený (technik/vedoucí/obchodník OP), i pro uživatele s rozsahem VSE
    const prideleno = {
      OR: [
        { techniciRel: { some: { technikId: userId } } },
        { vedouciId: userId },
        { op: { userId } },
      ],
    }
    const klientIds = q ? ((await najdiKlientIds(db, orgId, q)) ?? []) : []
    const zakazkaIds = q ? ((await najdiIdsBezDiakritiky(db, orgId, 'zakazka', q)) ?? []) : []
    const where = {
      orgId,
      ...archiv,
      AND: [
        ...(jenMoje ? [prideleno] : []),
        ...(q ? [{ OR: [{ id: { in: zakazkaIds } }, { klientId: { in: klientIds } }] }] : []),
      ],
    }
    const [rows, total] = await Promise.all([
      db.zakazka.findMany({
        where,
        select: {
          id: true, cislo: true, nazev: true, stav: true, technologie: true, mistoStavby: true,
          montazOd: true, montazDo: true, vytvoreno: true, titulniFotoUrl: true, vedouciId: true,
          klient: { select: { jmeno: true, prijmeni: true, ulice: true, mesto: true, psc: true } },
          techniciRel: { select: { technik: { select: { id: true, jmeno: true } } } },
          op: { select: { userId: true } },
          _count: { select: { fotky: true } },
        },
        orderBy: [{ montazOd: { sort: 'desc', nulls: 'last' } }, { vytvoreno: 'desc' }],
        skip,
        take: limit,
      }),
      db.zakazka.count({ where }),
    ])
    return NextResponse.json({
      data: rows.map(z => ({
        typ: 'zakazka' as const,
        id: z.id,
        cislo: z.cislo,
        nazev: z.nazev,
        stav: z.stav,
        technologie: z.technologie ?? null,
        klient: `${z.klient.jmeno} ${z.klient.prijmeni}`.trim(),
        adresa: z.mistoStavby || klientAdresa(z.klient),
        datum: z.montazDo ?? z.montazOd ?? z.vytvoreno,
        titulniFotoUrl: toAbsoluteUrl(z.titulniFotoUrl, origin),
        pocetFotek: z._count.fotky,
        technici: z.techniciRel.map(t => t.technik.jmeno),
        moje: z.vedouciId === userId || z.op?.userId === userId || z.techniciRel.some(t => t.technik.id === userId),
      })),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    })
  }

  // servis
  if (!getPlanLimits(plan).hasServiceModule) {
    return NextResponse.json({ error: 'Servisní modul není v plánu' }, { status: 403 })
  }
  const archiv = archivServisuWhere(session!)
  if (!archiv || servisScopeWhere(perms, userId) === null) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const klientIds = q ? ((await najdiKlientIds(db, orgId, q)) ?? []) : []
  const servisIds = q ? ((await najdiIdsBezDiakritiky(db, orgId, 'servis', q)) ?? []) : []
  const where = {
    orgId,
    ...archiv,
    AND: [
      ...(jenMoje ? [{ technikId: userId }] : []),
      ...(q
        ? [{ OR: [{ id: { in: servisIds } }, { klientId: { in: klientIds } }, { kontrakt: { klientId: { in: klientIds } } }] }]
        : []),
    ],
  }
  const [rows, total] = await Promise.all([
    db.servisniZakazka.findMany({
      where,
      select: {
        id: true, cislo: true, typ: true, stav: true, popis: true, adresaZasahu: true, fotky: true,
        skutecnyTermin: true, planovanyTermin: true, vytvoreno: true, technikId: true,
        technik: { select: { jmeno: true } },
        zarizeni: { select: { nazev: true } },
        kontrakt: { select: { klient: { select: { jmeno: true, prijmeni: true, ulice: true, mesto: true, psc: true } } } },
        klient: { select: { jmeno: true, prijmeni: true, ulice: true, mesto: true, psc: true } },
      },
      orderBy: [{ skutecnyTermin: { sort: 'desc', nulls: 'last' } }, { planovanyTermin: { sort: 'desc', nulls: 'last' } }, { vytvoreno: 'desc' }],
      skip,
      take: limit,
    }),
    db.servisniZakazka.count({ where }),
  ])
  return NextResponse.json({
    data: rows.map(z => {
      const klient = z.kontrakt?.klient ?? z.klient
      const fotky = Array.isArray(z.fotky) ? (z.fotky as unknown[]).filter((f): f is string => typeof f === 'string') : []
      return {
        typ: 'servis' as const,
        id: z.id,
        cislo: z.cislo,
        nazev: z.popis || z.zarizeni?.nazev || z.typ,
        stav: z.stav,
        technologie: z.zarizeni?.nazev ?? null,
        klient: klient ? `${klient.jmeno} ${klient.prijmeni}`.trim() : '',
        adresa: z.adresaZasahu ?? (klient ? klientAdresa(klient) : null),
        datum: z.skutecnyTermin ?? z.planovanyTermin ?? z.vytvoreno,
        titulniFotoUrl: toAbsoluteUrl(fotky[0] ?? null, origin),
        pocetFotek: fotky.length,
        technici: z.technik ? [z.technik.jmeno] : [],
        moje: z.technikId === userId,
      }
    }),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  })
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 })
}
