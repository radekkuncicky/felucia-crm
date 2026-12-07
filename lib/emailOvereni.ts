import { prisma } from '@/lib/prisma'
import { issueMagicLinkToken } from '@/lib/authTokens'
import { orgBaseUrl } from '@/lib/authCookie'
import { sendEmail, emailOvereni, isEmailConfigured } from '@/lib/email'

/**
 * Ověření e-mailu při registraci firmy (tvrdé): zakladatel se nepřihlásí,
 * dokud neklikne na odkaz z e-mailu. Odkaz je magic link s delší platností —
 * jeho použití přihlásí a nastaví User.emailOverenoAt (lib/auth.ts).
 * Stejně tak e-mail ověří magic link a nastavení hesla z resetu / pozvánky.
 *
 * Bez SMTP (vývoj, test) se ověřovat nedá → registrace je rovnou ověřená.
 */
export const OVERENI_PLATNOST_HODIN = 48

export function vyzadovatOvereniEmailu(): boolean {
  return isEmailConfigured()
}

/** Pošle ověřovací odkaz (nový token, starý nepoužitý se zneplatní). Vrací, zda e-mail odešel. */
export async function poslatOvereniEmailu(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { organization: { select: { nazev: true, slug: true } } },
  })
  if (!user || user.emailOverenoAt) return false
  const token = await issueMagicLinkToken(prisma, user.id, OVERENI_PLATNOST_HODIN * 60 * 60 * 1000)
  const base = orgBaseUrl(user.organization.slug)
  // Stránka je app/(auth)/magic-link (bez /auth prefixu); overeni=1 → texty a cíl /onboarding
  const url = `${base}/magic-link?token=${token}&overeni=1`
  try {
    await sendEmail(
      user.email,
      'Potvrďte svůj e-mail — Felucia',
      emailOvereni({
        jmeno: user.jmeno.split(' ')[0] || user.jmeno,
        orgNazev: user.organization.nazev,
        url,
        adresa: base.replace(/^https?:\/\//, ''),
        platnostHodin: OVERENI_PLATNOST_HODIN,
      }),
    )
    return true
  } catch (err) {
    console.error('[email-overeni] odeslání selhalo:', err)
    return false
  }
}
