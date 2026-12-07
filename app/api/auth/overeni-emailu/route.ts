import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { normalizeEmail, emailWhere } from '@/lib/authInput'
import { checkRateLimit, getClientIp } from '@/lib/rateLimit'
import { poslatOvereniEmailu } from '@/lib/emailOvereni'

/**
 * POST { email } — znovu poslat ověřovací odkaz po registraci.
 * Odpověď je vždy stejná (žádná enumerace účtů); posílá se jen neověřeným aktivním účtům.
 */
export async function POST(req: Request) {
  const ip = getClientIp(req)
  const body = await req.json().catch(() => ({}))
  const email = normalizeEmail(body?.email)
  if (!email) return NextResponse.json({ error: 'Vyplňte e-mail.' }, { status: 400 })

  if (
    checkRateLimit(`overeni:ip:${ip}`, 10, 60 * 60_000).limited ||
    checkRateLimit(`overeni:email:${email}`, 3, 15 * 60_000).limited
  ) {
    return NextResponse.json({ error: 'Odkaz jsme už poslali několikrát. Zkuste to za 15 minut a mrkněte i do spamu.' }, { status: 429 })
  }

  const users = await prisma.user.findMany({
    where: { email: emailWhere(email), emailOverenoAt: null, aktivni: true, organization: { aktivni: true } },
    select: { id: true },
  })
  for (const u of users) await poslatOvereniEmailu(u.id)

  return NextResponse.json({ ok: true })
}
