import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { orgPrisma } from '@/lib/orgPrisma'

vi.mock('next-auth', () => ({ getServerSession: vi.fn() }))
vi.mock('@/lib/push', () => ({ sendPushToUsers: vi.fn(async () => {}) }))

import { getServerSession } from 'next-auth'
import { PATCH as predavakPatch } from '@/app/api/predavaky/[id]/route'
import { POST as schvalitPost } from '@/app/api/predavaky/[id]/schvalit/route'
import { GET as vozidloGet } from '@/app/api/vozidla/[id]/route'
import { POST as prevodkyPost } from '@/app/api/prevodky/route'
import { GET as mobilVybavaGet } from '@/app/api/mobile/vybava/route'
import { POST as mobilZadostPost } from '@/app/api/mobile/vybava/zadost/route'
import { POST as mobilPredavakPolozka } from '@/app/api/mobile/predavak/[predavakId]/polozky/route'
import { stavProduktu } from '@/lib/sklad'
import {
  vytvorPrevodku, vyridPrevodku, zapisNakup, odesliInventuru, vyridInventuru,
  vytvorNaradiProtokol, podepsatNaradiProtokol, zasobaVozidla, VybavaError,
} from '@/lib/vybava'

/**
 * Výbava technika: sklad ve vozidle (převodky, nákup, předávák z auta, inventura) + nářadí.
 */

const RUN = `vybava-${Date.now()}`

let orgId: string
let ciziOrgId: string
let adminId: string
let technikId: string
let technik2Id: string
let productId: string
let vozidloId: string
let ciziVozidloId: string
let zakazkaId: string

function loginAs(userId: string, org: string, role = 'ADMIN') {
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: userId, orgId: org, role } } as never)
}

const hlavni = () => stavProduktu(orgPrisma(orgId), orgId, productId)
const auto = () => stavProduktu(orgPrisma(orgId), orgId, productId, vozidloId)

beforeAll(async () => {
  orgId = (await prisma.organization.create({ data: { nazev: 'Test Výbava', slug: RUN } })).id
  ciziOrgId = (await prisma.organization.create({ data: { nazev: 'Test Výbava cizí', slug: `${RUN}-cizi` } })).id
  adminId = (await prisma.user.create({ data: { orgId, jmeno: 'Skladník', email: `${RUN}-a@example.com`, hesloHash: 'x', role: 'ADMIN' } })).id
  technikId = (await prisma.user.create({ data: { orgId, jmeno: 'Veči', email: `${RUN}-t@example.com`, hesloHash: 'x', role: 'TECHNIK' } })).id
  technik2Id = (await prisma.user.create({ data: { orgId, jmeno: 'Tomáš', email: `${RUN}-t2@example.com`, hesloHash: 'x', role: 'TECHNIK' } })).id
  productId = (await prisma.product.create({
    data: { orgId, kod: 'CU-14', nazev: 'Měděná trubka 1/4', jednotka: 'm', standardniCena: 100, nakladovaCena: 60 },
  })).id
  vozidloId = (await prisma.vozidlo.create({ data: { orgId, nazev: 'Transit', spz: '1T1 2345', ridicId: technikId } })).id
  ciziVozidloId = (await prisma.vozidlo.create({ data: { orgId: ciziOrgId, nazev: 'Cizí' } })).id
  const klient = await prisma.client.create({ data: { orgId, jmeno: 'Karel', prijmeni: 'Klient' } })
  zakazkaId = (await prisma.zakazka.create({
    data: { orgId, cislo: `${RUN}-ZAK`, nazev: 'Klima', klientId: klient.id, vedouciId: adminId, stav: 'V_REALIZACI' },
  })).id
  // Hlavní sklad: 100 m
  await prisma.skladPohyb.create({ data: { orgId, productId, typ: 'PRIJEM_SKLAD', nazev: 'CU', mnozstvi: 100, vytvorilId: adminId } })
})

afterAll(async () => {
  for (const org of [orgId, ciziOrgId]) {
    await prisma.notification.deleteMany({ where: { orgId: org } })
    await prisma.auditLog.deleteMany({ where: { orgId: org } })
    await prisma.vyuctovaniPolozka.deleteMany({ where: { vyuctovani: { orgId: org } } })
    await prisma.vyuctovani.deleteMany({ where: { orgId: org } })
    await prisma.skladPohyb.deleteMany({ where: { orgId: org } })
    await prisma.predavakPolozka.deleteMany({ where: { predavak: { orgId: org } } })
    await prisma.predavak.deleteMany({ where: { orgId: org } })
    await prisma.prevodka.deleteMany({ where: { orgId: org } })
    await prisma.skladInventura.deleteMany({ where: { orgId: org } })
    await prisma.naradiProtokol.deleteMany({ where: { orgId: org } })
    await prisma.naradi.deleteMany({ where: { orgId: org } })
    await prisma.vozidlo.deleteMany({ where: { orgId: org } })
    await prisma.zakazka.deleteMany({ where: { orgId: org } })
    await prisma.client.deleteMany({ where: { orgId: org } })
    await prisma.product.deleteMany({ where: { orgId: org } })
    await prisma.user.deleteMany({ where: { orgId: org } })
    await prisma.organization.delete({ where: { id: org } })
  }
})

describe('převodky hlavní sklad ↔ auto', () => {
  it('naložení zapíše pohyby hned a změní oba sklady', async () => {
    const pr = await vytvorPrevodku({ orgId, userId: adminId, typ: 'NALOZENI', zdrojVozidloId: null, cilVozidloId: vozidloId, polozky: [{ productId, mnozstvi: 30 }] })
    expect(pr.cislo).toMatch(/^PRV-\d{2}-001$/)
    expect((await prisma.prevodka.findUnique({ where: { id: pr.id } }))?.stav).toBe('VYDANO')
    expect(await hlavni()).toEqual({ naSklade: 70, rezervovano: 0, dostupne: 70 })
    expect((await auto()).naSklade).toBe(30)
    const z = await zasobaVozidla(orgId, vozidloId)
    expect(z).toEqual([expect.objectContaining({ productId, mnozstvi: 30, jednotka: 'm' })])
  })

  it('výdej nad dostupné množství se odmítne a nic nezapíše', async () => {
    await expect(vytvorPrevodku({ orgId, userId: adminId, typ: 'NALOZENI', zdrojVozidloId: null, cilVozidloId: vozidloId, polozky: [{ productId, mnozstvi: 500 }] }))
      .rejects.toBeInstanceOf(VybavaError)
    expect((await hlavni()).naSklade).toBe(70)
    expect(await prisma.prevodka.count({ where: { orgId } })).toBe(1)
  })

  it('žádost technika → vydání s upraveným množstvím', async () => {
    const pr = await vytvorPrevodku({ orgId, userId: technikId, typ: 'ZADOST', zdrojVozidloId: null, cilVozidloId: vozidloId, polozky: [{ productId, mnozstvi: 20 }] })
    expect((await auto()).naSklade).toBe(30) // žádost sama nic nepřesune
    const pol = await prisma.prevodkaPolozka.findFirstOrThrow({ where: { prevodkaId: pr.id } })
    await vyridPrevodku({ orgId, userId: adminId, prevodkaId: pr.id, akce: 'VYDAT', polozky: [{ id: pol.id, mnozstvi: 10 }] })
    expect((await auto()).naSklade).toBe(40)
    expect((await hlavni()).naSklade).toBe(60)
    await expect(vyridPrevodku({ orgId, userId: adminId, prevodkaId: pr.id, akce: 'VYDAT' })).rejects.toThrow(/čekající/)
  })

  it('vrácení na sklad se zapíše až po přijetí; zamítnutí nic nemění', async () => {
    const pr = await vytvorPrevodku({ orgId, userId: technikId, typ: 'VRACENI', zdrojVozidloId: vozidloId, cilVozidloId: null, polozky: [{ productId, mnozstvi: 5 }] })
    expect((await auto()).naSklade).toBe(40)
    await vyridPrevodku({ orgId, userId: adminId, prevodkaId: pr.id, akce: 'PRIJMOUT' })
    expect((await auto()).naSklade).toBe(35)
    expect((await hlavni()).naSklade).toBe(65)

    const pr2 = await vytvorPrevodku({ orgId, userId: technikId, typ: 'VRACENI', zdrojVozidloId: vozidloId, cilVozidloId: null, polozky: [{ productId, mnozstvi: 1 }] })
    await vyridPrevodku({ orgId, userId: adminId, prevodkaId: pr2.id, akce: 'ZAMITNOUT', duvod: 'Nechej si to' })
    expect((await auto()).naSklade).toBe(35)
    await expect(vytvorPrevodku({ orgId, userId: technikId, typ: 'VRACENI', zdrojVozidloId: vozidloId, cilVozidloId: null, polozky: [{ productId, mnozstvi: 99 }] }))
      .rejects.toThrow(/Nedostatek/)
  })

  it('cizí vozidlo nejde použít', async () => {
    await expect(vytvorPrevodku({ orgId, userId: adminId, typ: 'NALOZENI', zdrojVozidloId: null, cilVozidloId: ciziVozidloId, polozky: [{ productId, mnozstvi: 1 }] }))
      .rejects.toThrow(/nenalezeno/)
  })

  it('nákup technika přibude jen v autě', async () => {
    await zapisNakup({ orgId, userId: technikId, vozidloId, polozky: [{ productId, mnozstvi: 5 }], poznamka: 'Velkoobchod Brno' })
    expect((await auto()).naSklade).toBe(40)
    expect((await hlavni()).naSklade).toBe(65)
  })
})

describe('předávák z auta', () => {
  it('schválení odepíše z auta, rezervace hlavního skladu beze změny; vrácení k úpravám vrátí do auta (i opakovaně)', async () => {
    loginAs(adminId, orgId)
    const predavak = await prisma.predavak.create({
      data: {
        orgId, zakazkaId, cislo: `${RUN}-PP`, technikId, stav: 'PODPISAN', podpisano: new Date(),
        polozky: { create: [{ nazev: 'CU-14 Měděná trubka 1/4', productId, vozidloId, planovanoMnozstvi: 12, mnozstviPouzito: 12, jednotka: 'm' }] },
      },
    })
    const pred = await hlavni()
    let res = await schvalitPost(new Request('http://test'), { params: { id: predavak.id } })
    expect(res.status).toBe(200)
    expect((await auto()).naSklade).toBe(28)
    expect(await hlavni()).toEqual(pred)
    const vyu = await prisma.vyuctovani.findFirstOrThrow({ where: { predavakId: predavak.id }, include: { polozky: true } })
    expect(vyu.polozky[0].productId).toBe(productId)

    const reopen = () => predavakPatch(new Request('http://test', { method: 'PATCH', body: JSON.stringify({ reopen: true }) }), { params: { id: predavak.id } })
    expect((await reopen()).status).toBe(200)
    expect((await auto()).naSklade).toBe(40)

    await prisma.predavak.update({ where: { id: predavak.id }, data: { stav: 'PODPISAN', podpisano: new Date() } })
    res = await schvalitPost(new Request('http://test'), { params: { id: predavak.id } })
    expect(res.status).toBe(200)
    expect((await auto()).naSklade).toBe(28)
    expect((await reopen()).status).toBe(200)
    expect((await auto()).naSklade).toBe(40) // ne 52 — vrací se jen netto
  })
})

describe('inventura auta', () => {
  it('rozdíl bez důvodu se odmítne; schválení zapíše KOREKCE', async () => {
    await expect(odesliInventuru({ orgId, userId: technikId, vozidloId, polozky: [{ productId, skutecnost: 37 }] })).rejects.toThrow(/důvod/)
    const inv = await odesliInventuru({ orgId, userId: technikId, vozidloId, polozky: [{ productId, skutecnost: 37, duvod: 'DROBNY_MATERIAL', poznamka: 'prostupy' }] })
    expect(inv.rozdilu).toBe(1)
    await expect(odesliInventuru({ orgId, userId: technikId, vozidloId, polozky: [] })).rejects.toThrow(/čeká/)
    expect((await auto()).naSklade).toBe(40)
    await vyridInventuru({ orgId, userId: adminId, inventuraId: inv.id, schvalit: true })
    expect((await auto()).naSklade).toBe(37)
    const k = await prisma.skladPohyb.findFirstOrThrow({ where: { orgId, inventuraId: inv.id } })
    expect(k.typ).toBe('KOREKCE')
    expect(Number(k.mnozstvi)).toBe(-3)
    expect(k.duvod).toMatch(/Drobný materiál: prostupy/)
    expect((await hlavni()).naSklade).toBe(65)
  })
})

describe('nářadí s protokolem', () => {
  it('předání → podpis změní držitele; převod a vrácení', async () => {
    const vyvev = await prisma.naradi.create({ data: { orgId, nazev: 'Vývěva Value', vyrobniCislo: 'V123', revizeDo: new Date(Date.now() + 10 * 86400_000) } })
    const p = await vytvorNaradiProtokol({ orgId, userId: adminId, typ: 'PREDANI', naradiIds: [vyvev.id], komuUserId: technikId })
    expect(p.cislo).toMatch(/^NAR-\d{2}-001$/)
    expect((await prisma.naradi.findUnique({ where: { id: vyvev.id } }))?.drzitelId).toBeNull()
    await expect(vytvorNaradiProtokol({ orgId, userId: adminId, typ: 'PREDANI', naradiIds: [vyvev.id], komuUserId: technik2Id })).rejects.toThrow(/čeká na podpis/)
    await expect(podepsatNaradiProtokol({ orgId, userId: technik2Id, jeSpravce: false, protokolId: p.id, podpisSvg: '<svg>xxxxxxxxxxxxxxxxxxxx</svg>' })).rejects.toThrow(/přebírající/)
    await podepsatNaradiProtokol({ orgId, userId: technikId, jeSpravce: false, protokolId: p.id, podpisSvg: '<svg>xxxxxxxxxxxxxxxxxxxx</svg>' })
    expect((await prisma.naradi.findUnique({ where: { id: vyvev.id } }))?.drzitelId).toBe(technikId)

    const prevod = await vytvorNaradiProtokol({ orgId, userId: adminId, typ: 'PREVOD', naradiIds: [vyvev.id], komuUserId: technik2Id })
    expect(prevod.odUserId).toBe(technikId)
    await podepsatNaradiProtokol({ orgId, userId: adminId, jeSpravce: true, protokolId: prevod.id, podpisSvg: '<svg>xxxxxxxxxxxxxxxxxxxx</svg>' })
    expect((await prisma.naradi.findUnique({ where: { id: vyvev.id } }))?.drzitelId).toBe(technik2Id)

    const vraceni = await vytvorNaradiProtokol({ orgId, userId: adminId, typ: 'VRACENI', naradiIds: [vyvev.id] })
    await podepsatNaradiProtokol({ orgId, userId: technik2Id, jeSpravce: false, protokolId: vraceni.id, podpisSvg: '<svg>xxxxxxxxxxxxxxxxxxxx</svg>' })
    expect((await prisma.naradi.findUnique({ where: { id: vyvev.id } }))?.drzitelId).toBeNull()
  })

  it('vlastní nářadí technika nejde předávat protokolem', async () => {
    const vrtacka = await prisma.naradi.create({ data: { orgId, nazev: 'Vrtačka', vlastnik: 'TECHNIK', drzitelId: technikId } })
    await expect(vytvorNaradiProtokol({ orgId, userId: adminId, typ: 'VRACENI', naradiIds: [vrtacka.id] })).rejects.toThrow(/firemního/)
  })
})

describe('API — oprávnění a izolace', () => {
  const post = (body: unknown) => new Request('http://test', { method: 'POST', body: JSON.stringify(body) })

  it('technik nemůže nakládat převodkou ani číst kartu auta na webu', async () => {
    loginAs(technikId, orgId, 'TECHNIK')
    expect((await prevodkyPost(post({ smer: 'NALOZIT', vozidloId, polozky: [{ productId, mnozstvi: 1 }] }))).status).toBe(403)
    expect((await vozidloGet(new Request('http://test'), { params: { id: vozidloId } })).status).toBe(403)
  })

  it('cizí vozidlo → 404', async () => {
    loginAs(adminId, orgId)
    expect((await vozidloGet(new Request('http://test'), { params: { id: ciziVozidloId } })).status).toBe(404)
  })

  it('mobil: technik vidí svoje auto bez cen a pošle žádost', async () => {
    loginAs(technikId, orgId, 'TECHNIK')
    const res = await mobilVybavaGet(new Request('http://test/api/mobile/vybava'))
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.vozidlo.id).toBe(vozidloId)
    expect(data.jeSpravce).toBe(false)
    expect(data.zasoba[0]).not.toHaveProperty('nakupniCena')
    expect(JSON.stringify(data)).not.toMatch(/nakladovaCena|porizovaciCena":\d/)
    const z = await mobilZadostPost(post({ polozky: [{ productId, mnozstvi: 2 }], poznamka: 'na pondělí' }))
    expect(z.status).toBe(201)
    // cizí auto technik použít nesmí
    expect((await mobilZadostPost(post({ vozidloId: ciziVozidloId, polozky: [{ productId, mnozstvi: 1 }] }))).status).toBe(404)
  })

  it('mobil: technik bez auta dostane srozumitelnou hlášku', async () => {
    loginAs(technik2Id, orgId, 'TECHNIK')
    const res = await mobilZadostPost(post({ polozky: [{ productId, mnozstvi: 1 }] }))
    expect(res.status).toBe(404)
    expect((await res.json()).error).toMatch(/Nemáš přiřazené žádné auto/)
  })

  it('mobil: položka z auta na předávák jen z vlastního auta', async () => {
    const predavak = await prisma.predavak.create({ data: { orgId, zakazkaId, cislo: `${RUN}-PP2`, technikId: technik2Id } })
    loginAs(technik2Id, orgId, 'HLAVNI_TECHNIK')
    const cizi = await mobilPredavakPolozka(post({ productId, vozidloId, mnozstvi: 1 }), { params: { predavakId: predavak.id } })
    expect(cizi.status).toBe(404)
    loginAs(technikId, orgId, 'HLAVNI_TECHNIK')
    const ok = await mobilPredavakPolozka(post({ productId, vozidloId, mnozstvi: 3 }), { params: { predavakId: predavak.id } })
    expect(ok.status).toBe(201)
    const pol = await ok.json()
    expect(pol.zAuta).toBe(true)
    expect(pol.nazev).toBe('CU-14 Měděná trubka 1/4')
  })
})
