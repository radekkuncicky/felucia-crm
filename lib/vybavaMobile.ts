import { NextResponse } from 'next/server'
import { getMobileOrWebSession, type MobileSession } from './mobile-helpers'
import { getPerms, type PermUser } from './permissions'
import { orgPrisma } from './orgPrisma'
import { vozidloUzivatele, VybavaError } from './vybava'

/**
 * Session pro mobilní výbavu. Výbavu vidí každý přihlášený uživatel Tech appky —
 * svoje auto (je řidič) a svoje nářadí. Správce = sklad PLNY (vidí tým, vydává, schvaluje).
 */
export async function vybavaSession(req: Request): Promise<
  { err: NextResponse; s?: never } | { err?: never; s: { session: MobileSession; orgId: string; userId: string; jeSpravce: boolean; origin: string } }
> {
  const session = await getMobileOrWebSession(req)
  if (!session) return { err: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const perms = getPerms(session.user as PermUser)
  return {
    s: {
      session,
      orgId: session.user.orgId,
      userId: session.user.id,
      jeSpravce: perms.sklad === 'PLNY',
      origin: requestOrigin(req),
    },
  }
}

/** Veřejný origin (za nginxem je req.url http://localhost:3000 — telefon by obrázek nenačetl). */
function requestOrigin(req: Request): string {
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
  const proto = req.headers.get('x-forwarded-proto') ?? 'https'
  return host ? `${proto.split(',')[0].trim()}://${host}` : new URL(req.url).origin
}

/** Auto technika, nebo (správce) zadané vozidlo org. */
export async function vozidloProAkci(orgId: string, userId: string, jeSpravce: boolean, vozidloId?: unknown) {
  if (typeof vozidloId === 'string' && vozidloId) {
    const v = await orgPrisma(orgId).vozidlo.findFirst({ where: { id: vozidloId, orgId, aktivni: true } })
    if (!v) throw new VybavaError('Vozidlo nenalezeno', 404)
    if (v.ridicId !== userId && !jeSpravce) throw new VybavaError('Tohle auto nemáš přiřazené', 403)
    return v
  }
  const v = await vozidloUzivatele(orgId, userId)
  if (!v) throw new VybavaError('Nemáš přiřazené žádné auto — požádej vedoucího, ať tě nastaví jako řidiče', 404)
  return v
}

export function spravceOnly(jeSpravce: boolean) {
  return jeSpravce ? null : NextResponse.json({ error: 'Jen pro správce skladu' }, { status: 403 })
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 })
}
