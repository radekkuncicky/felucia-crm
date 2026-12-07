import { NextResponse } from 'next/server'
import { orgPrisma } from '@/lib/orgPrisma'
import { getPerms, servisScopeWhere, zakazkyScopeWhere } from '@/lib/permissions'
import { getPlanLimits } from '@/lib/planLimits'
import { getOrgSettings } from '@/lib/orgSettings'
import { getMobileOrWebSession, requireTechnikOrAdmin } from '@/lib/mobile-helpers'
import { najdiKlientIds, najdiIdsBezDiakritiky } from '@/lib/clientSearch'

const LIMIT = 20
const AKTIVNI_ZAKAZKY = ['NOVA', 'PRIRAZENA', 'V_REALIZACI']
const AKTIVNI_SERVISY = ['NOVA', 'NAPLANOVANA', 'PROBIHA', 'CEKA']

type Cil = {
  typ: 'zakazka' | 'servis'
  id: string
  cislo: string
  titulek: string
  klient: string
  stav: string
  aktivni: boolean
  prideleny: boolean
}

/**
 * GET /api/mobile/vykaz/cile?q= — výběr zakázky/servisu pro zápis hodin v appce („Přidat jinou
 * zakázku“ na obrazovce Konec dne, 2026-12-07). Hledá v CELÉ firmě (aktivní napřed, pak hotové),
 * `prideleny` říká, jestli na ní uživatel je — jinak se záznam uloží jako „mimo přidělení“.
 * Bez q: moje aktivní zakázky a servisy. Žádné ceny ani kontakty.
 */
export async function GET(req: Request) {
  const session = await getMobileOrWebSession(req)
  const authErr = requireTechnikOrAdmin(session)
  if (authErr) return authErr

  const { id: userId, orgId, plan } = session!.user
  const perms = getPerms(session!.user)
  const db = orgPrisma(orgId)
  const q = (new URL(req.url).searchParams.get('q') ?? '').trim().slice(0, 100)

  const mojeZ = zakazkyScopeWhere(perms, userId)
  const mojeS = servisScopeWhere(perms, userId)
  const settings = await getOrgSettings(orgId)
  const sServisem = mojeS !== null && getPlanLimits(plan).hasServiceModule && settings.modulServis !== false

  // filtr hledání (bez q jen moje aktivní)
  let zWhere: Record<string, unknown> | null = null
  let sWhere: Record<string, unknown> | null = null
  if (q) {
    const klientIds = (await najdiKlientIds(db, orgId, q)) ?? []
    if (mojeZ !== null) {
      const ids = (await najdiIdsBezDiakritiky(db, orgId, 'zakazka', q)) ?? []
      zWhere = { orgId, OR: [{ id: { in: ids } }, { klientId: { in: klientIds } }] }
    }
    if (sServisem) {
      const ids = (await najdiIdsBezDiakritiky(db, orgId, 'servis', q)) ?? []
      sWhere = {
        orgId,
        stav: { not: 'ZRUSENA' },
        OR: [{ id: { in: ids } }, { klientId: { in: klientIds } }, { kontrakt: { klientId: { in: klientIds } } }],
      }
    }
  } else {
    if (mojeZ !== null) zWhere = { orgId, stav: { in: AKTIVNI_ZAKAZKY }, AND: [mojeZ] }
    if (sServisem) sWhere = { orgId, stav: { in: AKTIVNI_SERVISY }, AND: [mojeS] }
  }

  const [zakazky, servisy] = await Promise.all([
    zWhere
      ? db.zakazka.findMany({
          where: zWhere,
          select: {
            id: true, cislo: true, nazev: true, stav: true, vedouciId: true,
            klient: { select: { jmeno: true, prijmeni: true } },
            op: { select: { userId: true } },
            techniciRel: { select: { technikId: true } },
          },
          orderBy: [{ montazOd: { sort: 'desc', nulls: 'last' } }, { vytvoreno: 'desc' }],
          take: 60,
        })
      : Promise.resolve([]),
    sWhere
      ? db.servisniZakazka.findMany({
          where: sWhere,
          select: {
            id: true, cislo: true, popis: true, typ: true, stav: true, technikId: true,
            zarizeni: { select: { nazev: true } },
            klient: { select: { jmeno: true, prijmeni: true } },
            kontrakt: { select: { klient: { select: { jmeno: true, prijmeni: true } } } },
          },
          orderBy: [{ planovanyTermin: { sort: 'desc', nulls: 'last' } }, { vytvoreno: 'desc' }],
          take: 60,
        })
      : Promise.resolve([]),
  ])

  const zakazkyVse = perms.zakazky === 'VSE'
  const servisVse = perms.servis === 'VSE'
  const cile: Cil[] = [
    ...zakazky.map(z => ({
      typ: 'zakazka' as const,
      id: z.id,
      cislo: z.cislo,
      titulek: z.nazev,
      klient: `${z.klient.jmeno} ${z.klient.prijmeni}`.trim(),
      stav: z.stav,
      aktivni: AKTIVNI_ZAKAZKY.includes(z.stav),
      prideleny: zakazkyVse || z.vedouciId === userId || z.op?.userId === userId || z.techniciRel.some(t => t.technikId === userId),
    })),
    ...servisy.map(s => {
      const k = s.kontrakt?.klient ?? s.klient
      return {
        typ: 'servis' as const,
        id: s.id,
        cislo: s.cislo ?? '—',
        titulek: s.popis?.slice(0, 80) || s.zarizeni?.nazev || 'Servis',
        klient: k ? `${k.jmeno} ${k.prijmeni}`.trim() : '',
        stav: s.stav,
        aktivni: AKTIVNI_SERVISY.includes(s.stav),
        prideleny: servisVse || s.technikId === userId,
      }
    }),
  ]
  // aktivní napřed, pak přidělené, v rámci skupiny pořadí z DB (nejnovější termín)
  const serazene = cile
    .map((c, i) => ({ c, i }))
    .sort((a, b) => Number(b.c.aktivni) - Number(a.c.aktivni) || Number(b.c.prideleny) - Number(a.c.prideleny) || a.i - b.i)
    .slice(0, LIMIT)
    .map(x => x.c)

  return NextResponse.json({ cile: serazene })
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 })
}
