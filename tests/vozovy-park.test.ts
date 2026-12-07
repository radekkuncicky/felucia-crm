import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { orgPrisma } from '@/lib/orgPrisma'

vi.mock('next-auth', () => ({ getServerSession: vi.fn() }))
vi.mock('@/lib/push', () => ({ sendPushToUsers: vi.fn(async () => {}) }))

import { getServerSession } from 'next-auth'
import { sendPushToUsers } from '@/lib/push'
import { PATCH as parkPatch } from '@/app/api/vozidla/[id]/park/route'
import { POST as kmPost } from '@/app/api/vozidla/[id]/km/route'
import { PATCH as zavadaPatch } from '@/app/api/vozidla/zavady/[zid]/route'
import { GET as mobilVybavaGet } from '@/app/api/mobile/vybava/route'
import { POST as mobilKmPost } from '@/app/api/mobile/vybava/km/route'
import { POST as mobilZavadaPost } from '@/app/api/mobile/vybava/zavada/route'
import { terminyVozidla, souhrnTerminu, dnesPraha, sweepTerminyVozidel, textTerminu } from '@/lib/vozovyPark'

/**
 * Vozový park: termíny aut (STK, pojištění, známka, servis), stav km, závady z appky, upozornění.
 */

const RUN = `vozpark-${Date.now()}`

let orgId: string
let ciziOrgId: string
let adminId: string
let technikId: string
let vozidloId: string
let ciziVozidloId: string

function loginAs(userId: string, org: string, role = 'ADMIN') {
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: userId, orgId: org, role } } as never)
}
const den = (posun: number, od = new Date()) => new Date(dnesPraha(od).getTime() + posun * 86400_000)
const json = (body: unknown, method = 'POST') => new Request('http://localhost/x', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const notif = (userId: string) => prisma.notification.findMany({ where: { orgId, userId, typ: 'VOZIDLO' }, orderBy: { createdAt: 'asc' } })

beforeAll(async () => {
  orgId = (await prisma.organization.create({ data: { nazev: 'Test Vozový park', slug: RUN } })).id
  ciziOrgId = (await prisma.organization.create({ data: { nazev: 'Test Vozový park cizí', slug: `${RUN}-cizi` } })).id
  adminId = (await prisma.user.create({ data: { orgId, jmeno: 'Správce', email: `${RUN}-a@example.com`, hesloHash: 'x', role: 'ADMIN' } })).id
  technikId = (await prisma.user.create({ data: { orgId, jmeno: 'Veči', email: `${RUN}-t@example.com`, hesloHash: 'x', role: 'TECHNIK' } })).id
  vozidloId = (await prisma.vozidlo.create({ data: { orgId, nazev: 'Transit', spz: '1T1 2345', ridicId: technikId } })).id
  ciziVozidloId = (await prisma.vozidlo.create({ data: { orgId: ciziOrgId, nazev: 'Cizí' } })).id
})

afterAll(async () => {
  for (const org of [orgId, ciziOrgId]) {
    await prisma.notification.deleteMany({ where: { orgId: org } })
    await prisma.vozidloZavada.deleteMany({ where: { orgId: org } })
    await prisma.vozidloKm.deleteMany({ where: { orgId: org } })
    await prisma.vozidlo.deleteMany({ where: { orgId: org } })
    await prisma.user.deleteMany({ where: { orgId: org } })
    await prisma.organization.delete({ where: { id: org } })
  }
})

describe('termíny — výpočet stavu', () => {
  it('prošlé / brzy / OK, seřazené od nejhoršího; servis podle km', () => {
    const t = terminyVozidla({
      stkDo: den(40), pojisteniDo: den(-1), havarijniDo: null, dalnicniZnamkaDo: den(10), servisDo: null,
      servisKm: 100_000, stavKm: 99_500,
    })
    expect(t.map(x => [x.key, x.stav])).toEqual([
      ['pojisteniDo', 'PROSLE'], ['dalnicniZnamkaDo', 'BRZY'], ['servisKm', 'BRZY'], ['stkDo', 'OK'],
    ])
    expect(t.find(x => x.key === 'servisKm')!.zbyvaKm).toBe(500)
    expect(souhrnTerminu(t)).toBe('PROSLE')
    expect(souhrnTerminu([])).toBeNull()
    expect(textTerminu(t.find(x => x.key === 'dalnicniZnamkaDo')!)).toMatch(/za 10 dní/)
  })

  it('den v Praze — těsně po půlnoci místního času je už nový den', () => {
    // 23:30 UTC 31. 12. = 0:30 1. 1. v Praze (zima, UTC+1)
    expect(dnesPraha(new Date('2026-12-31T23:30:00Z')).toISOString()).toBe('2027-01-01T00:00:00.000Z')
  })
})

describe('web API — termíny, km, závady', () => {
  it('správce uloží termíny; technik ne; cizí org nenajde', async () => {
    loginAs(adminId, orgId)
    const res = await parkPatch(json({ stkDo: den(30).toISOString().slice(0, 10), servisKm: '120000', vin: 'wf0xxxttgxab12345', rokVyroby: 2021 }, 'PATCH'), { params: { id: vozidloId } })
    expect(res.status).toBe(200)
    const { vozidlo } = await res.json()
    expect(vozidlo.vin).toBe('WF0XXXTTGXAB12345')
    expect(vozidlo.servisKm).toBe(120000)
    expect(vozidlo.terminy.find((t: { key: string }) => t.key === 'stkDo').stav).toBe('BRZY')

    loginAs(technikId, orgId, 'TECHNIK')
    expect((await parkPatch(json({ stkDo: null }, 'PATCH'), { params: { id: vozidloId } })).status).toBe(403)

    loginAs(adminId, orgId)
    expect((await parkPatch(json({ stkDo: null }, 'PATCH'), { params: { id: ciziVozidloId } })).status).toBe(404)
    expect((await parkPatch(json({ stkDo: 'zitra' }, 'PATCH'), { params: { id: vozidloId } })).status).toBe(422)
  })

  it('km: řidič v appce nejde pod poslední stav, správce smí opravit; servis podle km upozorní', async () => {
    loginAs(technikId, orgId, 'TECHNIK')
    expect((await mobilKmPost(json({ km: 118_000 }))).status).toBe(201)
    expect((await mobilKmPost(json({ km: 117_000 }))).status).toBe(422)
    expect((await mobilKmPost(json({ km: 'hodně' }))).status).toBe(422)
    // překročení hranice 1 000 km před servisem (120 000)
    vi.mocked(sendPushToUsers).mockClear()
    expect((await mobilKmPost(json({ km: 119_100 }))).status).toBe(201)
    const pred = await notif(adminId)
    expect(pred.at(-1)!.zprava).toMatch(/za 900 km servisní prohlídka/)
    expect(sendPushToUsers).toHaveBeenCalledWith(orgId, [technikId], expect.objectContaining({ title: 'Servis auta' }))
    // druhý zápis pod servisem už znovu neupozorní
    await mobilKmPost(json({ km: 119_200 }))
    expect((await notif(adminId)).length).toBe(pred.length)
    // překročení servisu
    await mobilKmPost(json({ km: 120_050 }))
    expect((await notif(adminId)).at(-1)!.zprava).toMatch(/objednejte servis/)

    loginAs(adminId, orgId)
    expect((await kmPost(json({ km: 12_005 }), { params: { id: vozidloId } })).status).toBe(201) // oprava překlepu dolů
    const v = await prisma.vozidlo.findUniqueOrThrow({ where: { id: vozidloId } })
    expect(v.stavKm).toBe(12_005)
    expect(await prisma.vozidloKm.count({ where: { vozidloId } })).toBe(5)
  })

  it('závada z appky: upozorní správce (ne nahlašujícího), správce vyřeší a znovu otevře', async () => {
    loginAs(technikId, orgId, 'TECHNIK')
    const fd = new FormData()
    fd.set('popis', 'Nesvítí levé potkávací')
    fd.set('km', '12100')
    const res = await mobilZavadaPost(new Request('http://localhost/x', { method: 'POST', body: fd }))
    expect(res.status).toBe(201)
    const { id } = await res.json()
    expect((await notif(adminId)).at(-1)!.zprava).toMatch(/Veči hlásí závadu na Transit \(1T1 2345\): Nesvítí/)
    expect((await notif(technikId)).some(n => n.zprava.includes('hlásí závadu'))).toBe(false)

    const prazdna = new FormData()
    prazdna.set('popis', ' ')
    expect((await mobilZavadaPost(new Request('http://localhost/x', { method: 'POST', body: prazdna }))).status).toBe(422)

    // přehled v appce: termíny, km, otevřená závada
    const p = await (await mobilVybavaGet(new Request('http://localhost/api/mobile/vybava'))).json()
    expect(p.vozidlo.stavKm).toBe(12_005)
    expect(p.vozidlo.terminy.some((t: { key: string }) => t.key === 'stkDo')).toBe(true)
    expect(p.vozidlo.zavady).toHaveLength(1)

    // technik nevyřeší
    expect((await zavadaPatch(json({ vyresit: true }, 'PATCH'), { params: { zid: id } })).status).toBe(403)
    loginAs(adminId, orgId)
    expect((await zavadaPatch(json({ vyresit: true, reseni: 'Žárovka H7' }, 'PATCH'), { params: { zid: id } })).status).toBe(200)
    let z = await prisma.vozidloZavada.findUniqueOrThrow({ where: { id } })
    expect([z.stav, z.reseni, z.vyresilId]).toEqual(['VYRESENA', 'Žárovka H7', adminId])
    await zavadaPatch(json({ vyresit: false }, 'PATCH'), { params: { zid: id } })
    z = await prisma.vozidloZavada.findUniqueOrThrow({ where: { id } })
    expect([z.stav, z.reseni]).toEqual(['OTEVRENA', null])

    // cizí org závadu nevidí (RLS + orgPrisma)
    expect(await orgPrisma(ciziOrgId).vozidloZavada.count()).toBe(0)
  })
})

describe('worker — termíny za 30 / 14 dní a dnes', () => {
  it('upozorní jen v konkrétní dny, řidiče i správce; vyřazená auta ne', async () => {
    const now = new Date()
    await prisma.vozidlo.update({ where: { id: vozidloId }, data: { stkDo: den(30, now), pojisteniDo: den(0, now), dalnicniZnamkaDo: den(29, now), havarijniDo: den(14, now), servisDo: null } })
    const vyrazene = await prisma.vozidlo.create({ data: { orgId, nazev: 'Staré', aktivni: false, stkDo: den(14, now) } })
    await prisma.notification.deleteMany({ where: { orgId } })

    const n = await sweepTerminyVozidel(prisma, now)
    const mojeAdmin = await notif(adminId)
    const mojeTech = await notif(technikId)
    expect(mojeAdmin.map(x => x.zprava)).toEqual(expect.arrayContaining([
      expect.stringMatching(/^Transit \(1T1 2345\): Havarijní pojištění končí za 14 dní/),
      expect.stringMatching(/^Transit \(1T1 2345\): STK končí za 30 dní/),
      'Transit (1T1 2345): dnes končí povinné ručení',
    ]))
    expect(mojeAdmin).toHaveLength(3)
    expect(mojeTech).toHaveLength(3)
    expect(mojeAdmin[0].url).toBe(`/vozidla/${vozidloId}`)
    expect(n).toBeGreaterThanOrEqual(3)
    expect((await prisma.notification.findMany({ where: { orgId, zprava: { contains: 'Staré' } } })).length).toBe(0)
    await prisma.vozidlo.delete({ where: { id: vyrazene.id } })
  })
})
