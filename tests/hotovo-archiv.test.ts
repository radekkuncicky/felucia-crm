import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { ROLE_PRESETS, type Permissions } from '@/lib/permissions'

vi.mock('next-auth', () => ({ getServerSession: vi.fn() }))

import { GET as hotovoGet } from '@/app/api/mobile/hotovo/route'
import { GET as zakazkaGet, PATCH as zakazkaPatch } from '@/app/api/mobile/zakazka/[id]/route'
import { GET as podkladyGet } from '@/app/api/mobile/zakazka/[id]/podklady/route'
import { POST as komentarPost } from '@/app/api/mobile/zakazka/[id]/komentar/route'
import { GET as servisGet, PATCH as servisPatch } from '@/app/api/mobile/servis/zakazky/[id]/route'
import { GET as cileGet } from '@/app/api/mobile/vykaz/cile/route'
import { getServerSession } from 'next-auth'

/**
 * Karta „Hotovo“ v appce Felucia Tech (2026-12-07): dokončené zakázky a servisy celé firmy
 * jen ke čtení + výběr libovolné zakázky pro zápis hodin.
 */

const RUN = `hotovo-${Date.now()}`
const TECHNIK_PERMS: Permissions = { ...ROLE_PRESETS.TECHNIK, servis: 'VLASTNI' }

let orgId: string
let org2Id: string
let technikId: string
let kolegaId: string
let jinaOrgTechnikId: string
let mojeHotovaId: string
let kolegovaHotovaId: string
let kolegovaAktivniId: string
let jinaOrgHotovaId: string
let kolegovServisHotovyId: string
let kolegovServisAktivniId: string

function login(id: string, oid = orgId, perms: Permissions = TECHNIK_PERMS) {
  vi.mocked(getServerSession).mockResolvedValue({ user: { id, orgId: oid, role: 'TECHNIK', plan: 'PROFESSIONAL', perms } } as never)
}
const req = (method: string, url = 'http://test', body?: unknown) =>
  new Request(url, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })

beforeAll(async () => {
  const org = await prisma.organization.create({ data: { nazev: 'Test Hotovo', slug: RUN, plan: 'PROFESSIONAL' } })
  orgId = org.id
  const org2 = await prisma.organization.create({ data: { nazev: 'Test Hotovo 2', slug: `${RUN}-2`, plan: 'PROFESSIONAL' } })
  org2Id = org2.id
  technikId = (await prisma.user.create({ data: { orgId, jmeno: 'Veči', email: `${RUN}-t@example.com`, hesloHash: 'x', role: 'TECHNIK' } })).id
  kolegaId = (await prisma.user.create({ data: { orgId, jmeno: 'Tomáš', email: `${RUN}-k@example.com`, hesloHash: 'x', role: 'TECHNIK' } })).id
  jinaOrgTechnikId = (await prisma.user.create({ data: { orgId: org2Id, jmeno: 'Jiný', email: `${RUN}-j@example.com`, hesloHash: 'x', role: 'TECHNIK' } })).id
  const klient = await prisma.client.create({ data: { orgId, jmeno: 'Jana', prijmeni: 'Dvořáková' } })
  const klient2 = await prisma.client.create({ data: { orgId: org2Id, jmeno: 'Petr', prijmeni: 'Cizí' } })

  mojeHotovaId = (await prisma.zakazka.create({
    data: { orgId, cislo: `${RUN}-1`, nazev: 'Klima Dvořáková', klientId: klient.id, stav: 'HOTOVO', techniciRel: { create: { technikId } } },
  })).id
  kolegovaHotovaId = (await prisma.zakazka.create({
    data: { orgId, cislo: `${RUN}-2`, nazev: 'Tepelné čerpadlo Lhota', klientId: klient.id, stav: 'VYUCTOVANA', techniciRel: { create: { technikId: kolegaId } } },
  })).id
  kolegovaAktivniId = (await prisma.zakazka.create({
    data: { orgId, cislo: `${RUN}-3`, nazev: 'Rekuperace Zlín', klientId: klient.id, stav: 'V_REALIZACI', techniciRel: { create: { technikId: kolegaId } } },
  })).id
  jinaOrgHotovaId = (await prisma.zakazka.create({
    data: { orgId: org2Id, cislo: `${RUN}-4`, nazev: 'Cizí hotová', klientId: klient2.id, stav: 'HOTOVO' },
  })).id
  await prisma.zakazkaFoto.create({ data: { zakazkaId: kolegovaHotovaId, url: '/uploads/test.jpg', nahralId: kolegaId } })

  kolegovServisHotovyId = (await prisma.servisniZakazka.create({
    data: { orgId, cislo: `${RUN}-S1`, typ: 'PORUCHA', popis: 'Nechladí', klientId: klient.id, technikId: kolegaId, stav: 'DOKONCENA', nakladyMaterial: 1234 } as never,
  })).id
  kolegovServisAktivniId = (await prisma.servisniZakazka.create({
    data: { orgId, cislo: `${RUN}-S2`, typ: 'PORUCHA', popis: 'Kape voda', klientId: klient.id, technikId: kolegaId, stav: 'NAPLANOVANA' } as never,
  })).id
})

afterAll(async () => {
  for (const oid of [orgId, org2Id]) {
    await prisma.notification.deleteMany({ where: { orgId: oid } })
    await prisma.orgSettings.deleteMany({ where: { orgId: oid } })
    await prisma.servisniZakazka.deleteMany({ where: { orgId: oid } })
    await prisma.zakazka.deleteMany({ where: { orgId: oid } })
    await prisma.client.deleteMany({ where: { orgId: oid } })
    await prisma.user.deleteMany({ where: { orgId: oid } })
    await prisma.organization.delete({ where: { id: oid } })
  }
})

describe('GET /api/mobile/hotovo', () => {
  it('dokončené zakázky celé firmy, ne aktivní a ne cizí org', async () => {
    login(technikId)
    const d = await (await hotovoGet(req('GET'))).json()
    const ids = d.data.map((x: { id: string }) => x.id)
    expect(ids).toContain(mojeHotovaId)
    expect(ids).toContain(kolegovaHotovaId)
    expect(ids).not.toContain(kolegovaAktivniId)
    expect(ids).not.toContain(jinaOrgHotovaId)
    expect(d.data.find((x: { id: string }) => x.id === mojeHotovaId).moje).toBe(true)
    expect(d.data.find((x: { id: string }) => x.id === kolegovaHotovaId)).toMatchObject({ moje: false, technici: ['Tomáš'], pocetFotek: 1 })
  })

  it('moje=1 a hledání bez diakritiky', async () => {
    login(technikId)
    const moje = await (await hotovoGet(req('GET', 'http://test?moje=1'))).json()
    expect(moje.data.map((x: { id: string }) => x.id)).toEqual([mojeHotovaId])
    const hledani = await (await hotovoGet(req('GET', 'http://test?q=cerpadlo'))).json()
    expect(hledani.data.map((x: { id: string }) => x.id)).toEqual([kolegovaHotovaId])
  })

  it('servisy: jen dokončené', async () => {
    login(technikId)
    const d = await (await hotovoGet(req('GET', 'http://test?typ=servis'))).json()
    const ids = d.data.map((x: { id: string }) => x.id)
    expect(ids).toContain(kolegovServisHotovyId)
    expect(ids).not.toContain(kolegovServisAktivniId)
  })
})

describe('detail cizí hotové zakázky jen ke čtení', () => {
  it('GET projde s jenCteni, PATCH a komentář ne', async () => {
    login(technikId)
    const r = await zakazkaGet(req('GET'), { params: { id: kolegovaHotovaId } })
    expect(r.status).toBe(200)
    expect((await r.json()).jenCteni).toBe(true)
    expect((await podkladyGet(req('GET'), { params: { id: kolegovaHotovaId } })).status).toBe(200)
    expect((await zakazkaPatch(req('PATCH', 'http://test', { mistoStavby: 'x' }), { params: { id: kolegovaHotovaId } })).status).toBe(403)
    expect((await komentarPost(req('POST', 'http://test', { text: 'x' }), { params: { id: kolegovaHotovaId } })).status).toBe(403)
  })

  it('vlastní hotová má plný přístup, cizí aktivní a cizí org vůbec', async () => {
    login(technikId)
    expect((await (await zakazkaGet(req('GET'), { params: { id: mojeHotovaId } })).json()).jenCteni).toBe(false)
    expect((await zakazkaGet(req('GET'), { params: { id: kolegovaAktivniId } })).status).toBe(403)
    expect((await zakazkaGet(req('GET'), { params: { id: jinaOrgHotovaId } })).status).toBe(403)
    login(jinaOrgTechnikId, org2Id)
    expect((await zakazkaGet(req('GET'), { params: { id: kolegovaHotovaId } })).status).toBe(403)
  })

  it('servis: dokončený jen ke čtení bez nákladů, aktivní cizí ne, PATCH ne', async () => {
    login(technikId)
    const r = await servisGet(req('GET'), { params: { id: kolegovServisHotovyId } })
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({ jenCteni: true, nakladyMaterial: null })
    expect((await servisGet(req('GET'), { params: { id: kolegovServisAktivniId } })).status).toBe(403)
    expect((await servisPatch(req('PATCH', 'http://test', { zprava: 'x' }), { params: { id: kolegovServisHotovyId } })).status).toBe(403)
  })
})

describe('GET /api/mobile/vykaz/cile', () => {
  it('bez dotazu jen moje aktivní (tady nic)', async () => {
    login(technikId)
    const d = await (await cileGet(req('GET'))).json()
    expect(d.cile).toEqual([])
  })

  it('hledá v celé firmě, aktivní napřed, s příznakem přidělení', async () => {
    login(technikId)
    const d = await (await cileGet(req('GET', 'http://test?q=dvorakova'))).json()
    const ids = d.cile.map((c: { id: string }) => c.id)
    expect(ids).toEqual(expect.arrayContaining([mojeHotovaId, kolegovaHotovaId, kolegovaAktivniId, kolegovServisAktivniId, kolegovServisHotovyId]))
    expect(d.cile[0].aktivni).toBe(true)
    expect(d.cile.find((c: { id: string }) => c.id === mojeHotovaId).prideleny).toBe(true)
    expect(d.cile.find((c: { id: string }) => c.id === kolegovaAktivniId).prideleny).toBe(false)
    login(jinaOrgTechnikId, org2Id)
    const cizi = await (await cileGet(req('GET', 'http://test?q=dvorakova'))).json()
    expect(cizi.cile).toEqual([])
  })
})
