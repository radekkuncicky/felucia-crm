import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

vi.mock('next-auth', () => ({ getServerSession: vi.fn() }))
// Ověřování je zapnuté jen se SMTP — v testu ho „zapneme“, ale nic reálně neodesíláme
const sent: { to: string; subject: string; html: string }[] = []
vi.mock('@/lib/email', () => ({
  sendEmail: vi.fn(async (to: string, subject: string, html: string) => { sent.push({ to, subject, html }) }),
  sendOrgEmail: vi.fn(),
  emailWelcome: vi.fn(() => 'WELCOME'),
  emailOvereni: vi.fn((p: { url: string }) => `OVERENI ${p.url}`),
  emailResetPassword: vi.fn((_j: string, url: string) => `RESET ${url}`),
  emailMagicLink: vi.fn(() => ''),
  emailPozvanka: vi.fn(() => ''),
  emailResetOdSpravce: vi.fn(() => ''),
  emailTechnikInvite: vi.fn(() => ''),
  emailPasswordChanged: vi.fn(() => ''),
  isEmailConfigured: () => true,
  isOrgEmailConfigured: vi.fn(async () => false),
}))

import { prisma } from '@/lib/prisma'
import { POST as registerPost } from '@/app/api/auth/register/route'
import { POST as overeniPost } from '@/app/api/auth/overeni-emailu/route'
import { POST as mobileLogin } from '@/app/api/auth/mobile/login/route'
import { issuePasswordResetToken } from '@/lib/authTokens'
import { POST as resetPost } from '@/app/api/auth/reset-password/route'
import { authOptions } from '@/lib/auth'

/** Tvrdé ověření e-mailu po registraci firmy (2026-11-23) */

const RUN = `overeni-${Date.now()}`
const EMAIL = `zakladatel@${RUN}.cz`
const HESLO = 'ZakladatelHeslo1'
let ip = 0
const json = (body: unknown) =>
  new Request('http://test', { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': `10.7.${Math.floor(++ip / 200)}.${ip % 200}` }, body: JSON.stringify(body) })

type Authorize = (c: Record<string, string>, r: unknown) => Promise<{ id: string } | null>
const authorize: Authorize = (c, r) =>
  (authOptions.providers[0] as unknown as { options: { authorize: Authorize } }).options.authorize(c, r)
const req = () => ({ headers: { 'x-real-ip': `10.6.${Math.floor(++ip / 200)}.${ip % 200}` } })
const tokenZ = (html: string) => new URL(html.split(' ')[1]).searchParams.get('token')!

let orgId = ''

beforeAll(async () => {
  const res = await registerPost(json({ nazevFirmy: `Ověření ${RUN}`, jmeno: 'Jana', prijmeni: 'Zakladatelová', email: EMAIL, heslo: HESLO, slug: RUN }) as never)
  expect(res.status).toBe(201)
  const d = await res.json()
  orgId = d.orgId
  expect(d.overeni).toBe(true)
  expect(d.odeslano).toBe(true)
})

afterAll(async () => {
  if (!orgId) return
  await prisma.auditLog.deleteMany({ where: { orgId } })
  await prisma.organization.delete({ where: { id: orgId } }).catch(() => {})
})

describe('registrace s ověřením e-mailu', () => {
  it('účet je neověřený a odešel ověřovací (ne uvítací) e-mail s odkazem na subdoménu', async () => {
    const u = await prisma.user.findFirstOrThrow({ where: { orgId } })
    expect(u.emailOverenoAt).toBeNull()
    const mail = sent.filter(m => m.to === EMAIL)
    expect(mail).toHaveLength(1)
    expect(mail[0].html).toMatch(/^OVERENI https:\/\/.+\/magic-link\?token=[0-9a-f]+&overeni=1$/)
  })

  it('přihlášení heslem na webu i v appce se odmítne s EMAIL_NOT_VERIFIED; špatné heslo nic neprozradí', async () => {
    await expect(authorize({ email: EMAIL, password: HESLO }, req())).rejects.toThrow('EMAIL_NOT_VERIFIED')
    expect(await authorize({ email: EMAIL, password: 'SpatneHeslo123' }, req())).toBeNull()
    const m = await mobileLogin(json({ email: EMAIL, password: HESLO }) as never)
    expect(m.status).toBe(401)
    expect((await m.json()).code).toBe('EMAIL_NOT_VERIFIED')
  })

  it('poslat znovu: nový odkaz, starý přestane platit; neznámý e-mail dostane stejnou odpověď', async () => {
    const stary = tokenZ(sent.filter(m => m.to === EMAIL).at(-1)!.html)
    expect((await overeniPost(json({ email: ` ${EMAIL.toUpperCase()} ` }))).status).toBe(200)
    const novy = tokenZ(sent.filter(m => m.to === EMAIL).at(-1)!.html)
    expect(novy).not.toBe(stary)
    expect(await authorize({ magicToken: stary }, req())).toBeNull()

    const pred = sent.length
    expect((await overeniPost(json({ email: `nikdo@${RUN}.cz` }))).status).toBe(200)
    expect(sent.length).toBe(pred)
  })

  it('kliknutí na odkaz ověří e-mail a přihlásí; pak funguje i heslo', async () => {
    const t = tokenZ(sent.filter(m => m.to === EMAIL).at(-1)!.html)
    expect(await authorize({ magicToken: t }, req())).toMatchObject({ email: EMAIL })
    const u = await prisma.user.findFirstOrThrow({ where: { orgId } })
    expect(u.emailOverenoAt).not.toBeNull()
    expect(await authorize({ email: EMAIL, password: HESLO }, req())).toMatchObject({ email: EMAIL })
  })

  it('ověřenému účtu se odkaz znovu neposílá', async () => {
    const pred = sent.length
    await overeniPost(json({ email: EMAIL }))
    expect(sent.length).toBe(pred)
  })

  it('nastavení hesla odkazem z e-mailu (reset / pozvánka) e-mail taky ověří', async () => {
    await prisma.user.updateMany({ where: { orgId }, data: { emailOverenoAt: null } })
    const u0 = await prisma.user.findFirstOrThrow({ where: { orgId } })
    const token = await issuePasswordResetToken(prisma, u0.id, 60 * 60_000)
    const r = await resetPost(json({ token, newPassword: 'NoveHesloZak1' }))
    expect(r.status).toBe(200)
    const u = await prisma.user.findFirstOrThrow({ where: { orgId } })
    expect(u.emailOverenoAt).not.toBeNull()
  })
})

describe('ostatní účty', () => {
  it('uživatel založený jinak než registrací je ověřený z výchozí hodnoty', async () => {
    const u = await prisma.user.create({ data: { orgId, jmeno: 'Kolega', email: `kolega@${RUN}.cz`, hesloHash: 'x' } })
    expect(u.emailOverenoAt).not.toBeNull()
  })
})
