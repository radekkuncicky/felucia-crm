/**
 * Výbava technika (2026-12-07): sklad ve vozidle + nářadí.
 *
 * Sklad vozidla = pohyby SkladPohyb s `vozidloId` (viz lib/sklad.ts).
 * - Převodka (Prevodka) přesouvá materiál mezi hlavním skladem (null) a autem:
 *     NALOZENI  — skladník/manažer, vzniká rovnou VYDANO (pohyby hned)
 *     ZADOST    — technik žádá o doplnění, správce VYDÁ (s úpravou množství) nebo ZAMÍTNE
 *     VRACENI   — technik vrací na sklad (ODESLANO), správce PŘIJME nebo ZAMÍTNE
 *   Pohyby (PREVOD_VYDEJ ze zdroje + PREVOD_PRIJEM do cíle) se zapíšou až při VYDANO/PRIJATO.
 * - Inventura auta: technik spočítá zásobu, rozdíly s důvodem; po schválení → KOREKCE.
 * - Nářadí: držitel se mění až podpisem protokolu (NaradiProtokol).
 *
 * Technik nikdy nevidí ceny — serializace pro mobil ceny nevrací.
 */
import type { Prisma, PrevodkaTyp, InventuraDuvod, NaradiProtokolTyp } from '@prisma/client'
import { prisma } from './prisma'
import { orgPrisma, type OrgPrismaClient } from './orgPrisma'
import { stavSkladu, round3, formatQty, type SkladRef } from './sklad'
import { listUsersWithPermValue } from './zakazkyHelpers'
import { sendPushToUsers } from './push'

/** Transakční klient orgPrisma (`db.$transaction(async tx => …)`). */
type Tx = Omit<OrgPrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends' | '$use'>

export class VybavaError extends Error {
  constructor(message: string, public status = 422) {
    super(message)
  }
}

export type PolozkaVstup = { productId: string; mnozstvi: number }

// ─── Čísla dokladů ────────────────────────────────────────────────────────

async function dalsiCislo(orgId: string, prefix: string, posledni: () => Promise<{ cislo: string } | null>) {
  const last = await posledni()
  const lastNum = last ? parseInt(last.cislo.slice(prefix.length), 10) || 0 : 0
  return `${prefix}${String(lastNum + 1).padStart(3, '0')}`
}

export function generatePrevodkaCislo(orgId: string) {
  const prefix = `PRV-${new Date().getFullYear().toString().slice(2)}-`
  return dalsiCislo(orgId, prefix, () =>
    prisma.prevodka.findFirst({ where: { orgId, cislo: { startsWith: prefix } }, orderBy: { cislo: 'desc' }, select: { cislo: true } }),
  )
}

export function generateNaradiProtokolCislo(orgId: string) {
  const prefix = `NAR-${new Date().getFullYear().toString().slice(2)}-`
  return dalsiCislo(orgId, prefix, () =>
    prisma.naradiProtokol.findFirst({ where: { orgId, cislo: { startsWith: prefix } }, orderBy: { cislo: 'desc' }, select: { cislo: true } }),
  )
}

/** Unikátní číslo i při souběhu: při kolizi @@unique zkusit znovu. */
async function sCislem<T>(gen: () => Promise<string>, fn: (cislo: string) => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    const cislo = await gen()
    try {
      return await fn(cislo)
    } catch (e) {
      if (i < 4 && (e as { code?: string }).code === 'P2002') continue
      throw e
    }
  }
}

// ─── Vozidla ──────────────────────────────────────────────────────────────

/** Vozidlo, kde je uživatel řidičem (první aktivní). */
export async function vozidloUzivatele(orgId: string, userId: string) {
  return orgPrisma(orgId).vozidlo.findFirst({
    where: { orgId, ridicId: userId, aktivni: true },
    orderBy: { vytvoreno: 'asc' },
  })
}

export function nazevSkladu(v: { nazev: string; spz: string | null } | null) {
  if (!v) return 'Hlavní sklad'
  return v.spz ? `${v.nazev} (${v.spz})` : v.nazev
}

/** Zásoba vozidla s názvy produktů (bez cen), jen kladné/nenulové řádky. */
export async function zasobaVozidla(orgId: string, vozidloId: string) {
  const db = orgPrisma(orgId)
  const stav = await stavSkladu(db, orgId, undefined, vozidloId)
  const ids = Array.from(stav.keys())
  const produkty = ids.length
    ? await db.product.findMany({
        where: { orgId, id: { in: ids } },
        select: { id: true, kod: true, nazev: true, jednotka: true },
      })
    : []
  return produkty
    .map(p => ({ productId: p.id, kod: p.kod, nazev: p.nazev, jednotka: p.jednotka, mnozstvi: stav.get(p.id)?.naSklade ?? 0 }))
    .filter(z => z.mnozstvi !== 0)
    .sort((a, b) => a.nazev.localeCompare(b.nazev, 'cs'))
}

// ─── Převodky ─────────────────────────────────────────────────────────────

async function nactiProdukty(db: OrgPrismaClient, orgId: string, polozky: PolozkaVstup[]) {
  const ids = Array.from(new Set(polozky.map(p => p.productId)))
  const produkty = await db.product.findMany({
    where: { orgId, id: { in: ids } },
    select: { id: true, nazev: true, kod: true, jednotka: true, nakladovaCena: true },
  })
  if (produkty.length !== ids.length) throw new VybavaError('Některý produkt neexistuje', 404)
  return new Map(produkty.map(p => [p.id, p]))
}

function normalizujPolozky(polozky: PolozkaVstup[]) {
  const map = new Map<string, number>()
  for (const p of polozky) {
    const q = round3(Number(p.mnozstvi))
    if (!p.productId || !Number.isFinite(q) || q <= 0) continue
    map.set(p.productId, round3((map.get(p.productId) ?? 0) + q))
  }
  const out = Array.from(map, ([productId, mnozstvi]) => ({ productId, mnozstvi }))
  if (!out.length) throw new VybavaError('Přidejte aspoň jednu položku s množstvím')
  return out
}

/** Zkontroluje, že ve zdroji je dost (hlavní sklad: dostupné; auto: na skladě). */
async function zkontrolujZdroj(tx: Tx, orgId: string, zdroj: SkladRef, polozky: { productId: string; mnozstvi: number; nazev: string; jednotka: string }[]) {
  const stav = await stavSkladu(tx, orgId, polozky.map(p => p.productId), zdroj)
  const chybi = polozky.filter(p => {
    const s = stav.get(p.productId)
    const k = zdroj ? (s?.naSklade ?? 0) : (s?.dostupne ?? 0)
    return k + 1e-9 < p.mnozstvi
  })
  if (chybi.length) {
    const t = chybi.map(p => {
      const s = stav.get(p.productId)
      const k = zdroj ? (s?.naSklade ?? 0) : (s?.dostupne ?? 0)
      return `${p.nazev} (k dispozici ${formatQty(Math.max(k, 0))} ${p.jednotka})`
    })
    throw new VybavaError(`Nedostatek ve skladu ${zdroj ? 'vozidla' : 'Hlavní sklad'}: ${t.join(', ')}`)
  }
}

/** Zapíše pohyby převodky (zdroj → cíl) a nastaví stav. Volat v transakci. */
async function provedPrevodku(tx: Tx, orgId: string, prevodkaId: string, userId: string, stav: 'VYDANO' | 'PRIJATO') {
  const pr = await tx.prevodka.findFirst({ where: { id: prevodkaId, orgId }, include: { polozky: true } })
  if (!pr) throw new VybavaError('Převodka nenalezena', 404)
  const polozky = pr.polozky.filter(p => p.productId && Number(p.mnozstvi) > 0).map(p => ({
    productId: p.productId!, mnozstvi: Number(p.mnozstvi), nazev: p.nazev, jednotka: p.jednotka,
  }))
  if (!polozky.length) throw new VybavaError('Převodka nemá žádné položky')
  await zkontrolujZdroj(tx, orgId, pr.zdrojVozidloId, polozky)
  const ceny = new Map(
    (await tx.product.findMany({ where: { orgId, id: { in: polozky.map(p => p.productId) } }, select: { id: true, nakladovaCena: true } }))
      .map(p => [p.id, p.nakladovaCena]),
  )
  for (const p of polozky) {
    const spolecne = {
      orgId, productId: p.productId, prevodkaId: pr.id, nazev: p.nazev, mnozstvi: p.mnozstvi,
      nakupniCena: ceny.get(p.productId) ?? undefined, duvod: `Převodka ${pr.cislo}`, vytvorilId: userId,
    }
    await tx.skladPohyb.create({ data: { ...spolecne, vozidloId: pr.zdrojVozidloId, typ: 'PREVOD_VYDEJ' } })
    await tx.skladPohyb.create({ data: { ...spolecne, vozidloId: pr.cilVozidloId, typ: 'PREVOD_PRIJEM' } })
  }
  // Souběh: jen jeden request smí převodku překlopit
  const flip = await tx.prevodka.updateMany({
    where: { id: pr.id, stav: pr.stav },
    data: { stav, vyridilId: userId, vyrizeno: new Date() },
  })
  if (flip.count !== 1) throw new VybavaError('Převodku mezitím vyřídil někdo jiný', 409)
}

export async function vytvorPrevodku(params: {
  orgId: string
  userId: string
  typ: PrevodkaTyp
  zdrojVozidloId: string | null
  cilVozidloId: string | null
  polozky: PolozkaVstup[]
  poznamka?: string | null
  /** false = bez notifikací (správce rovnou vykládá auto na sklad) */
  upozornit?: boolean
}) {
  const { orgId, userId, typ } = params
  if (params.zdrojVozidloId === params.cilVozidloId) throw new VybavaError('Zdroj a cíl převodky musí být různé sklady')
  const db = orgPrisma(orgId)
  for (const vid of [params.zdrojVozidloId, params.cilVozidloId]) {
    if (vid && !(await db.vozidlo.findFirst({ where: { id: vid, orgId }, select: { id: true } }))) {
      throw new VybavaError('Vozidlo nenalezeno', 404)
    }
  }
  const polozky = normalizujPolozky(params.polozky)
  const produkty = await nactiProdukty(db, orgId, polozky)
  const stav = typ === 'NALOZENI' ? 'VYDANO' : typ === 'ZADOST' ? 'ZADOST' : 'ODESLANO'

  const prevodka = await sCislem(() => generatePrevodkaCislo(orgId), cislo =>
    db.$transaction(async tx => {
      if (typ === 'VRACENI') {
        await zkontrolujZdroj(tx, orgId, params.zdrojVozidloId, polozky.map(p => ({ ...p, nazev: produkty.get(p.productId)!.nazev, jednotka: produkty.get(p.productId)!.jednotka })))
      }
      const pr = await tx.prevodka.create({
        data: {
          orgId, cislo, typ,
          stav: stav === 'VYDANO' ? 'ZADOST' : stav, // VYDANO nastaví provedPrevodku
          zdrojVozidloId: params.zdrojVozidloId,
          cilVozidloId: params.cilVozidloId,
          poznamka: params.poznamka?.trim() || null,
          vytvorilId: userId,
          polozky: {
            create: polozky.map((p, i) => {
              const pr = produkty.get(p.productId)!
              return { orgId, productId: p.productId, nazev: pr.kod ? `${pr.kod} ${pr.nazev}` : pr.nazev, mnozstvi: p.mnozstvi, jednotka: pr.jednotka, poradi: i }
            }),
          },
        },
      })
      if (stav === 'VYDANO') await provedPrevodku(tx, orgId, pr.id, userId, 'VYDANO')
      return pr
    }),
  )

  // Upozornění (mimo transakci, nikdy neshodí akci)
  if (params.upozornit !== false) void upozorniNaPrevodku(orgId, prevodka.id, 'nova').catch(() => {})
  return prevodka
}

/**
 * Vyřízení převodky správcem: VYDAT (žádost, volitelně s upravenými množstvími),
 * PRIJMOUT (vrácení) nebo ZAMITNOUT.
 */
export async function vyridPrevodku(params: {
  orgId: string
  userId: string
  prevodkaId: string
  akce: 'VYDAT' | 'PRIJMOUT' | 'ZAMITNOUT'
  polozky?: { id: string; mnozstvi: number }[]
  duvod?: string | null
}) {
  const { orgId, userId, prevodkaId, akce } = params
  const db = orgPrisma(orgId)
  const pr = await db.prevodka.findFirst({ where: { id: prevodkaId, orgId }, include: { polozky: true } })
  if (!pr) throw new VybavaError('Převodka nenalezena', 404)

  if (akce === 'ZAMITNOUT') {
    if (pr.stav !== 'ZADOST' && pr.stav !== 'ODESLANO') throw new VybavaError('Převodka už je vyřízená')
    await db.prevodka.update({
      where: { id: pr.id },
      data: { stav: 'ZAMITNUTO', vyridilId: userId, vyrizeno: new Date(), duvodZamitnuti: params.duvod?.trim() || null },
    })
  } else if (akce === 'VYDAT') {
    if (pr.stav !== 'ZADOST') throw new VybavaError('Vydat lze jen čekající žádost')
    await db.$transaction(async tx => {
      if (params.polozky?.length) {
        for (const u of params.polozky) {
          const p = pr.polozky.find(x => x.id === u.id)
          if (!p) continue
          const q = round3(Number(u.mnozstvi))
          if (!Number.isFinite(q) || q < 0) throw new VybavaError('Neplatné množství')
          if (q === 0) await tx.prevodkaPolozka.delete({ where: { id: p.id } })
          else await tx.prevodkaPolozka.update({ where: { id: p.id }, data: { mnozstvi: q } })
        }
      }
      await provedPrevodku(tx, orgId, pr.id, userId, 'VYDANO')
    })
  } else {
    if (pr.stav !== 'ODESLANO') throw new VybavaError('Přijmout lze jen odeslané vrácení')
    await db.$transaction(tx => provedPrevodku(tx, orgId, pr.id, userId, 'PRIJATO'))
  }
  void upozorniNaPrevodku(orgId, pr.id, 'vyrizena').catch(() => {})
}

// ─── Nákup technika (velkoobchod) ─────────────────────────────────────────

export async function zapisNakup(params: { orgId: string; userId: string; vozidloId: string; polozky: PolozkaVstup[]; poznamka?: string | null; fotoUrl?: string | null }) {
  const { orgId, userId, vozidloId } = params
  const db = orgPrisma(orgId)
  const polozky = normalizujPolozky(params.polozky)
  const produkty = await nactiProdukty(db, orgId, polozky)
  const duvod = ['Nákup technikem', params.poznamka?.trim(), params.fotoUrl ? `účtenka: ${params.fotoUrl}` : null].filter(Boolean).join(' — ')
  await db.$transaction(async tx => {
    for (const p of polozky) {
      const pr = produkty.get(p.productId)!
      await tx.skladPohyb.create({
        data: {
          orgId, vozidloId, productId: p.productId, typ: 'PRIJEM_SKLAD', nazev: pr.kod ? `${pr.kod} ${pr.nazev}` : pr.nazev,
          mnozstvi: p.mnozstvi, nakupniCena: pr.nakladovaCena ?? undefined, duvod, vytvorilId: userId,
        },
      })
    }
  })
  const [vozidlo, user] = await Promise.all([
    db.vozidlo.findFirst({ where: { id: vozidloId, orgId }, select: { nazev: true, spz: true } }),
    db.user.findFirst({ where: { id: userId, orgId }, select: { jmeno: true } }),
  ])
  void upozorniSpravce(orgId, userId, 'SKLAD_VYBAVA',
    `${user?.jmeno ?? 'Technik'} zapsal nákup do ${nazevSkladu(vozidlo)}: ${polozky.length} položek`,
    `/sklad?tab=vozidla&vozidlo=${vozidloId}`).catch(() => {})
}

// ─── Inventura ────────────────────────────────────────────────────────────

export async function odesliInventuru(params: {
  orgId: string
  userId: string
  vozidloId: string
  polozky: { productId: string; skutecnost: number; duvod?: InventuraDuvod | null; poznamka?: string | null }[]
  poznamka?: string | null
}) {
  const { orgId, userId, vozidloId } = params
  const db = orgPrisma(orgId)
  const otevrena = await db.skladInventura.findFirst({ where: { orgId, vozidloId, stav: 'ODESLANA' }, select: { id: true } })
  if (otevrena) throw new VybavaError('Pro toto auto už čeká inventura na schválení')

  const stav = await stavSkladu(db, orgId, undefined, vozidloId)
  const zadane = new Map(params.polozky.map(p => [p.productId, p]))
  const ids = Array.from(new Set([...Array.from(stav.keys()), ...Array.from(zadane.keys())]))
  const produkty = await db.product.findMany({ where: { orgId, id: { in: ids } }, select: { id: true, kod: true, nazev: true, jednotka: true } })
  const radky = produkty.map(p => {
    const ocekavano = stav.get(p.id)?.naSklade ?? 0
    const z = zadane.get(p.id)
    const skutecnost = z ? round3(Math.max(Number(z.skutecnost) || 0, 0)) : ocekavano
    return { p, ocekavano, skutecnost, duvod: z?.duvod ?? null, poznamka: z?.poznamka?.trim() || null }
  }).filter(r => r.ocekavano !== 0 || r.skutecnost !== 0)
  const rozdily = radky.filter(r => r.skutecnost !== r.ocekavano)
  if (rozdily.some(r => !r.duvod)) throw new VybavaError('U každého rozdílu vyberte důvod')

  const inv = await db.skladInventura.create({
    data: {
      orgId, vozidloId, provedlId: userId, poznamka: params.poznamka?.trim() || null,
      polozky: {
        create: radky.map(r => ({
          orgId, productId: r.p.id, nazev: r.p.kod ? `${r.p.kod} ${r.p.nazev}` : r.p.nazev, jednotka: r.p.jednotka,
          ocekavano: r.ocekavano, skutecnost: r.skutecnost,
          duvod: r.skutecnost !== r.ocekavano ? r.duvod : null, poznamka: r.poznamka,
        })),
      },
    },
  })
  const user = await db.user.findFirst({ where: { id: userId, orgId }, select: { jmeno: true } })
  void upozorniSpravce(orgId, userId, 'SKLAD_VYBAVA',
    `${user?.jmeno ?? 'Technik'} odeslal inventuru auta — ${rozdily.length ? `${rozdily.length} rozdílů ke schválení` : 'bez rozdílů'}`,
    `/sklad?tab=vozidla&vozidlo=${vozidloId}`).catch(() => {})
  return { id: inv.id, rozdilu: rozdily.length }
}

export const DUVOD_LABEL: Record<InventuraDuvod, string> = {
  ZTRATA: 'Ztráta',
  DROBNY_MATERIAL: 'Drobný materiál',
  POSKOZENI: 'Poškozeno',
  JINE: 'Jiné',
}

/** Schválení inventury → KOREKCE rozdílů ve skladu vozidla. Rozdíl se počítá proti stavu v okamžiku schválení. */
export async function vyridInventuru(params: { orgId: string; userId: string; inventuraId: string; schvalit: boolean; poznamka?: string | null }) {
  const { orgId, userId, inventuraId } = params
  const db = orgPrisma(orgId)
  const inv = await db.skladInventura.findFirst({ where: { id: inventuraId, orgId }, include: { polozky: true } })
  if (!inv) throw new VybavaError('Inventura nenalezena', 404)
  if (inv.stav !== 'ODESLANA') throw new VybavaError('Inventura už je vyřízená')

  await db.$transaction(async tx => {
    const flip = await tx.skladInventura.updateMany({
      where: { id: inv.id, stav: 'ODESLANA' },
      data: { stav: params.schvalit ? 'SCHVALENA' : 'VRACENA', schvalilId: userId, schvaleno: new Date(), poznamka: params.poznamka?.trim() || inv.poznamka },
    })
    if (flip.count !== 1) throw new VybavaError('Inventuru mezitím vyřídil někdo jiný', 409)
    if (!params.schvalit) return
    // Rozdíl = skutečnost − očekávané v okamžiku sčítání; pozdější pohyby (převodky,
    // předáváky) jsou samostatné a korekce je nezkreslí.
    for (const p of inv.polozky) {
      const rozdil = round3(Number(p.skutecnost) - Number(p.ocekavano))
      if (rozdil === 0) continue
      const product = await tx.product.findFirst({ where: { id: p.productId, orgId }, select: { nakladovaCena: true } })
      await tx.skladPohyb.create({
        data: {
          orgId, vozidloId: inv.vozidloId, productId: p.productId, inventuraId: inv.id, typ: 'KOREKCE',
          nazev: p.nazev, mnozstvi: rozdil, nakupniCena: product?.nakladovaCena ?? undefined,
          duvod: `Inventura auta — ${p.duvod ? DUVOD_LABEL[p.duvod] : 'rozdíl'}${p.poznamka ? `: ${p.poznamka}` : ''}`,
          vytvorilId: userId,
        },
      })
    }
  })
  void sendPushToUsers(orgId, [inv.provedlId], {
    title: params.schvalit ? 'Inventura schválena' : 'Inventura vrácena',
    body: params.schvalit ? 'Stav auta byl srovnán podle inventury.' : (params.poznamka?.trim() || 'Inventuru je potřeba udělat znovu.'),
    data: { type: 'vybava', tab: 'auto' },
  }).catch(() => {})
}

// ─── Nářadí ───────────────────────────────────────────────────────────────

export const NARADI_TYP_LABEL: Record<NaradiProtokolTyp, string> = {
  PREDANI: 'Předání',
  VRACENI: 'Vrácení',
  PREVOD: 'Převod mezi kolegy',
}

/**
 * Založí protokol k podpisu. PREDANI: firma → komu; VRACENI: drzitel → firma (komuUserId = null);
 * PREVOD: drzitel → komu. Nářadí musí být firemní a u správného držitele.
 */
export async function vytvorNaradiProtokol(params: {
  orgId: string
  userId: string
  typ: NaradiProtokolTyp
  naradiIds: string[]
  komuUserId?: string | null
  poznamka?: string | null
}) {
  const { orgId, userId, typ } = params
  const db = orgPrisma(orgId)
  const ids = Array.from(new Set(params.naradiIds))
  if (!ids.length) throw new VybavaError('Vyberte nářadí')
  const naradi = await db.naradi.findMany({ where: { orgId, id: { in: ids } } })
  if (naradi.length !== ids.length) throw new VybavaError('Nářadí nenalezeno', 404)
  if (naradi.some(n => n.vlastnik !== 'FIRMA')) throw new VybavaError('Protokol jde jen u firemního nářadí')

  let odUserId: string | null = null
  const komuUserId = typ === 'VRACENI' ? null : params.komuUserId ?? null
  if (typ !== 'VRACENI') {
    if (!komuUserId) throw new VybavaError('Vyberte, komu se nářadí předává')
    const komu = await db.user.findFirst({ where: { id: komuUserId, orgId, aktivni: true }, select: { id: true } })
    if (!komu) throw new VybavaError('Uživatel nenalezen', 404)
  }
  if (typ === 'PREDANI') {
    if (naradi.some(n => n.drzitelId)) throw new VybavaError('Některé nářadí už někdo má — použijte převod nebo vrácení')
  } else {
    const drzitele = Array.from(new Set(naradi.map(n => n.drzitelId)))
    if (drzitele.length !== 1 || !drzitele[0]) throw new VybavaError('Vrátit/převést jde jen nářadí jednoho držitele')
    odUserId = drzitele[0]
    if (odUserId === komuUserId) throw new VybavaError('Nářadí už tento kolega má')
  }
  const cekajici = await db.naradiProtokolPolozka.findFirst({
    where: { orgId, naradiId: { in: ids }, protokol: { stav: 'CEKA_NA_PODPIS' } },
    select: { nazev: true },
  })
  if (cekajici) throw new VybavaError(`${cekajici.nazev} už čeká na podpis jiného protokolu`)

  const protokol = await sCislem(() => generateNaradiProtokolCislo(orgId), cislo =>
    db.naradiProtokol.create({
      data: {
        orgId, cislo, typ, odUserId, komuUserId, vytvorilId: userId, poznamka: params.poznamka?.trim() || null,
        polozky: {
          create: naradi.map(n => ({ orgId, naradiId: n.id, nazev: n.nazev, vyrobniCislo: n.vyrobniCislo, inventarniCislo: n.inventarniCislo })),
        },
      },
    }),
  )
  // Podepisuje přebírající (předání/převod) nebo vracející (vrácení)
  const podepisuje = typ === 'VRACENI' ? odUserId : komuUserId
  if (podepisuje && podepisuje !== userId) {
    void sendPushToUsers(orgId, [podepisuje], {
      title: 'Nářadí k podpisu',
      body: `${NARADI_TYP_LABEL[typ]} ${naradi.length === 1 ? naradi[0].nazev : `${naradi.length} kusů nářadí`} — potvrďte podpisem`,
      data: { type: 'vybava', tab: 'naradi' },
    }).catch(() => {})
  }
  return protokol
}

/** Kdo smí podepsat: přebírající (předání/převod), vracející (vrácení), nebo správce za něj na místě. */
export async function podepsatNaradiProtokol(params: { orgId: string; userId: string; jeSpravce: boolean; protokolId: string; podpisSvg: string; podepsal?: string | null }) {
  const { orgId, userId, protokolId } = params
  const db = orgPrisma(orgId)
  const p = await db.naradiProtokol.findFirst({ where: { id: protokolId, orgId }, include: { polozky: true } })
  if (!p) throw new VybavaError('Protokol nenalezen', 404)
  if (p.stav !== 'CEKA_NA_PODPIS') throw new VybavaError('Protokol už je podepsaný nebo zrušený')
  const podepisuje = p.typ === 'VRACENI' ? p.odUserId : p.komuUserId
  if (podepisuje !== userId && !params.jeSpravce) throw new VybavaError('Protokol podepisuje přebírající', 403)
  if (!params.podpisSvg || params.podpisSvg.length < 20 || params.podpisSvg.length > 500_000) throw new VybavaError('Chybí podpis')

  const podepisujiciUser = podepisuje ? await db.user.findFirst({ where: { id: podepisuje, orgId }, select: { jmeno: true } }) : null
  await db.$transaction(async tx => {
    const flip = await tx.naradiProtokol.updateMany({
      where: { id: p.id, stav: 'CEKA_NA_PODPIS' },
      data: { stav: 'PODEPSANO', podpisSvg: params.podpisSvg, podepsano: new Date(), podepsal: params.podepsal?.trim() || podepisujiciUser?.jmeno || null },
    })
    if (flip.count !== 1) throw new VybavaError('Protokol už je podepsaný', 409)
    await tx.naradi.updateMany({
      where: { orgId, id: { in: p.polozky.map(x => x.naradiId) } },
      data: { drzitelId: p.typ === 'VRACENI' ? null : p.komuUserId },
    })
  })
}

/** Firemní nářadí s revizí do `dni` dní (nebo prošlou), aktivní. */
export async function naradiKRevizi(orgId: string, dni: number) {
  const hranice = new Date(Date.now() + dni * 86400_000)
  return orgPrisma(orgId).naradi.findMany({
    where: { orgId, revizeDo: { not: null, lte: hranice }, stav: { in: ['OK', 'V_OPRAVE'] } },
    select: { id: true, nazev: true, revizeDo: true, drzitelId: true, vlastnik: true, inventarniCislo: true },
    orderBy: { revizeDo: 'asc' },
  })
}

export function stavRevize(revizeDo: Date | null): 'OK' | 'BRZY' | 'PROSLA' | null {
  if (!revizeDo) return null
  const dni = (revizeDo.getTime() - Date.now()) / 86400_000
  if (dni < 0) return 'PROSLA'
  if (dni <= 30) return 'BRZY'
  return 'OK'
}

// ─── Upozornění ───────────────────────────────────────────────────────────

/** Bell všem se skladem PLNY (kromě autora) + push do Tech appky manažerům. */
export async function upozorniSpravce(orgId: string, autorId: string, typ: string, zprava: string, url: string) {
  const users = (await listUsersWithPermValue(orgId, 'sklad', 'PLNY')).filter(u => u.id !== autorId)
  if (!users.length) return
  await orgPrisma(orgId).notification.createMany({ data: users.map(u => ({ orgId, userId: u.id, typ, zprava, url })) })
  await sendPushToUsers(orgId, users.map(u => u.id), { title: 'Výbava', body: zprava, data: { type: 'vybava', tab: 'tym' } })
}

const PREVODKA_TEXT: Record<PrevodkaTyp, string> = {
  NALOZENI: 'naložil do auta',
  ZADOST: 'žádá o doplnění auta',
  VRACENI: 'vrací materiál na sklad',
}

async function upozorniNaPrevodku(orgId: string, prevodkaId: string, kdy: 'nova' | 'vyrizena') {
  const db = orgPrisma(orgId)
  const pr = await db.prevodka.findFirst({
    where: { id: prevodkaId, orgId },
    include: {
      polozky: { select: { id: true } },
      vytvoril: { select: { id: true, jmeno: true } },
      zdrojVozidlo: { select: { nazev: true, spz: true, ridicId: true } },
      cilVozidlo: { select: { nazev: true, spz: true, ridicId: true } },
    },
  })
  if (!pr) return
  const n = pr.polozky.length
  if (kdy === 'nova') {
    if (pr.typ === 'NALOZENI') {
      const ridic = pr.cilVozidlo?.ridicId
      if (ridic && ridic !== pr.vytvoril.id) {
        await sendPushToUsers(orgId, [ridic], {
          title: 'Materiál naložen do auta',
          body: `${pr.vytvoril.jmeno} ti naložil ${n} položek (${pr.cislo})`,
          data: { type: 'vybava', tab: 'auto' },
        })
      }
      return
    }
    await upozorniSpravce(orgId, pr.vytvoril.id, 'SKLAD_VYBAVA',
      `${pr.vytvoril.jmeno} ${PREVODKA_TEXT[pr.typ]} — ${pr.cislo}, ${n} položek`, '/sklad?tab=prevodky')
    return
  }
  // vyřízená → autorovi (ne když si ji vyřídil sám, např. správce vykládá auto)
  if (pr.vyridilId === pr.vytvoril.id) return
  const text = pr.stav === 'ZAMITNUTO'
    ? `${pr.cislo} zamítnuta${pr.duvodZamitnuti ? `: ${pr.duvodZamitnuti}` : ''}`
    : pr.stav === 'VYDANO' ? `${pr.cislo} vydána — materiál je zapsaný v autě` : `${pr.cislo} přijata na sklad`
  await sendPushToUsers(orgId, [pr.vytvoril.id], { title: 'Převodka vyřízena', body: text, data: { type: 'vybava', tab: 'auto' } })
}

// ─── Serializace ──────────────────────────────────────────────────────────

export const prevodkaInclude = {
  polozky: { orderBy: { poradi: 'asc' as const } },
  vytvoril: { select: { id: true, jmeno: true } },
  vyridil: { select: { id: true, jmeno: true } },
  zdrojVozidlo: { select: { id: true, nazev: true, spz: true } },
  cilVozidlo: { select: { id: true, nazev: true, spz: true } },
} satisfies Prisma.PrevodkaInclude

export function serializePrevodka(p: Prisma.PrevodkaGetPayload<{ include: typeof prevodkaInclude }>) {
  return {
    id: p.id,
    cislo: p.cislo,
    typ: p.typ,
    stav: p.stav,
    zdroj: nazevSkladu(p.zdrojVozidlo),
    cil: nazevSkladu(p.cilVozidlo),
    zdrojVozidloId: p.zdrojVozidloId,
    cilVozidloId: p.cilVozidloId,
    poznamka: p.poznamka,
    duvodZamitnuti: p.duvodZamitnuti,
    vytvoril: p.vytvoril,
    vyridil: p.vyridil,
    vytvoreno: p.vytvoreno.toISOString(),
    vyrizeno: p.vyrizeno?.toISOString() ?? null,
    polozky: p.polozky.map(x => ({ id: x.id, productId: x.productId, nazev: x.nazev, mnozstvi: Number(x.mnozstvi), jednotka: x.jednotka })),
  }
}

export const POHYB_POPIS: Record<string, string> = {
  PRIJEM_SKLAD: 'Nákup / příjem',
  VYDEJ: 'Použito na zakázce',
  VRATKA_VYDEJE: 'Vráceno z protokolu',
  KOREKCE: 'Inventura',
  PREVOD_VYDEJ: 'Odvezeno',
  PREVOD_PRIJEM: 'Naloženo',
}

/** Pohyby vozidla pro timeline (bez cen). */
export async function pohybyVozidla(orgId: string, vozidloId: string, take = 30) {
  const rows = await orgPrisma(orgId).skladPohyb.findMany({
    where: { orgId, vozidloId },
    include: {
      zakazka: { select: { id: true, cislo: true, nazev: true } },
      prevodka: { select: { cislo: true, typ: true } },
      vytvoril: { select: { jmeno: true } },
      product: { select: { jednotka: true } },
    },
    orderBy: { vytvoreno: 'desc' },
    take,
  })
  return rows.map(r => {
    const q = Number(r.mnozstvi)
    const znamenko = r.typ === 'KOREKCE' ? Math.sign(q) : ['PRIJEM_SKLAD', 'VRATKA_VYDEJE', 'PREVOD_PRIJEM'].includes(r.typ) ? 1 : -1
    return {
      id: r.id,
      typ: r.typ,
      popis: r.typ === 'PREVOD_VYDEJ' && r.prevodka?.typ === 'VRACENI' ? 'Vráceno na sklad' : POHYB_POPIS[r.typ] ?? r.typ,
      nazev: r.nazev,
      mnozstvi: Math.abs(q) * znamenko,
      jednotka: r.product?.jednotka ?? 'ks',
      doklad: r.prevodka?.cislo ?? null,
      zakazka: r.zakazka ? { id: r.zakazka.id, cislo: r.zakazka.cislo, nazev: r.zakazka.nazev } : null,
      duvod: r.duvod,
      kdo: r.vytvoril.jmeno,
      vytvoreno: r.vytvoreno.toISOString(),
    }
  })
}
