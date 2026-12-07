import { NextResponse } from 'next/server'
import { normalizeEmail, isValidEmail, emailWhere, passwordError } from '@/lib/authInput'
import { orgBaseUrl } from '@/lib/authCookie'
import { FORBIDDEN_SLUGS } from '@/lib/slug'
import bcrypt from 'bcryptjs'
import { prisma } from '@/lib/prisma'
import { sendEmail, emailWelcome } from '@/lib/email'
import { vyzadovatOvereniEmailu, poslatOvereniEmailu } from '@/lib/emailOvereni'
import { checkRateLimit, getClientIp } from '@/lib/rateLimit'
import { seedOrgDefaults } from '@/lib/orgDefaults'
import { TRIAL_DNI } from '@/lib/planLimits'


function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .substring(0, 30)
}

export async function POST(req: Request) {
  // SECURITY FIX: Rate limit registration — max 5 per hour per IP to prevent spam account creation
  const ip = getClientIp(req)
  const { limited } = checkRateLimit(`register:${ip}`, 5, 60 * 60 * 1000)
  if (limited) {
    return NextResponse.json({ error: 'Příliš mnoho pokusů o registraci. Zkuste to za hodinu.' }, { status: 429 })
  }

  try {
    const body = await req.json()
    const { nazevFirmy, ico, jmeno, prijmeni, heslo, slug: rawSlug } = body
    const email = normalizeEmail(body.email)

    // ── Validace vstupů ────────────────────────────────────────────────────
    if (!nazevFirmy || !jmeno || !prijmeni || !email || !heslo) {
      return NextResponse.json({ error: 'Vyplňte všechna povinná pole.' }, { status: 400 })
    }
    if ([nazevFirmy, jmeno, prijmeni, email, heslo].some(v => typeof v !== 'string')) {
      return NextResponse.json({ error: 'Neplatný formát údajů.' }, { status: 400 })
    }
    if (!isValidEmail(email)) {
      return NextResponse.json({ error: 'Neplatný e-mail.' }, { status: 400 })
    }
    const chybaHesla = passwordError(heslo)
    if (chybaHesla) return NextResponse.json({ error: chybaHesla }, { status: 400 })

    // Slug z klienta prochází stejnou normalizací jako v check-slug — jde do hostname
    const slug = generateSlug(typeof rawSlug === 'string' && rawSlug ? rawSlug : nazevFirmy)
    if (slug.length < 3) {
      return NextResponse.json({ error: 'Název firmy je příliš krátký pro adresu.' }, { status: 400 })
    }

    if (FORBIDDEN_SLUGS.includes(slug)) {
      return NextResponse.json({ error: 'Tento název firmy není povolen.' }, { status: 400 })
    }

    // ── Kontrola unikátnosti ───────────────────────────────────────────────
    const [existingSlug, existingEmail] = await Promise.all([
      prisma.organization.findUnique({ where: { slug } }),
      prisma.user.findFirst({ where: { email: emailWhere(email) } }),
    ])

    if (existingSlug) {
      return NextResponse.json({ error: 'Tato subdoména je již obsazena.' }, { status: 409 })
    }
    if (existingEmail) {
      return NextResponse.json({ error: 'S tímto e-mailem už účet ve Felucii existuje. Přihlaste se, nebo si nechte poslat nové heslo.', code: 'EMAIL_EXISTS' }, { status: 409 })
    }

    // ── Transakce: org + user + kategorie ─────────────────────────────────
    const hesloHash = await bcrypt.hash(heslo, 12)

    const now = new Date()
    const trialEndsAt = new Date(now.getTime() + TRIAL_DNI * 24 * 60 * 60 * 1000)

    // Tvrdé ověření e-mailu: bez kliknutí na odkaz se zakladatel nepřihlásí (bez SMTP nejde → rovnou ověřený)
    const overeni = vyzadovatOvereniEmailu()

    let adminId = ''
    const org = await prisma.$transaction(async (tx) => {
      const newOrg = await tx.organization.create({
        data: {
          nazev: nazevFirmy,
          slug,
          ico: ico || null,
          plan: 'STARTER',
          planActiveTo: null,
          trialStartedAt: now,
          trialEndsAt,
          onboardingDone: false,
          onboardingStep: 0,
        },
      })

      const admin = await tx.user.create({
        data: {
          orgId: newOrg.id,
          jmeno: `${jmeno} ${prijmeni}`.trim(),
          email,
          hesloHash,
          role: 'ADMIN',
          emailOverenoAt: overeni ? null : new Date(),
        },
      })
      adminId = admin.id

      await tx.category.create({
        data: {
          orgId: newOrg.id,
          nazev: 'Obecné',
          barva: '#6B7280',
          poradi: 0,
        },
      })

      await seedOrgDefaults(tx, newOrg.id)

      return newOrg
    })

    if (overeni) {
      // Ověřovací e-mail nahrazuje uvítací (obsahuje adresu CRM a přihlásí rovnou do průvodce)
      const odeslano = await poslatOvereniEmailu(adminId)
      return NextResponse.json({ success: true, slug, orgId: org.id, overeni: true, odeslano }, { status: 201 })
    }

    // ── Uvítací email (volitelně) ──────────────────────────────────────────
    if (process.env.SMTP_HOST) {
      try {
        const loginUrl = `${orgBaseUrl(slug)}/auth/signin`
        await sendEmail(
          email,
          `Vítejte v FELUCIA CRM — ${jmeno}`,
          emailWelcome(jmeno, slug, loginUrl)
        )
      } catch {
        // email selhání není kritické
      }
    }

    return NextResponse.json({ success: true, slug, orgId: org.id }, { status: 201 })
  } catch (err) {
    console.error('[register]', err)
    return NextResponse.json({ error: 'Registrace se nezdařila. Zkuste to znovu.' }, { status: 500 })
  }
}
