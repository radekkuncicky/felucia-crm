import { getServerSession } from 'next-auth'
import { signUploadUrl } from './uploadSign'
import { authOptions } from '@/lib/auth'
import { getMobileSession } from '@/lib/mobile-auth'
import { prisma } from '@/lib/prisma'
import { NextResponse } from 'next/server'
import { dealScopeWhere, getPerms, zakazkyScopeWhere, servisScopeWhere, type Permissions, type RoleName } from '@/lib/permissions'

export type MobileSession = {
  user: {
    id: string
    orgId: string
    role: RoleName
    plan: string
    /** efektivní oprávnění (preset role + přepisy), pro getPerms() */
    perms: Permissions
    isSuperAdmin?: boolean
  }
}

/**
 * Bearer token first, then cookie session fallback.
 * Mobilní token nese jen userId/orgId — role, plán i oprávnění řeší getMobileSession z DB
 * (cache 60 s sdílená s webovým JWT), aby změna role v nastavení platila i pro appku.
 */
export async function getMobileOrWebSession(req: Request): Promise<MobileSession | null> {
  const mobile = await getMobileSession(req)
  if (mobile) {
    return {
      user: {
        id: mobile.user.id,
        orgId: mobile.user.orgId,
        role: mobile.user.role,
        plan: mobile.user.plan,
        perms: mobile.user.perms,
      },
    }
  }
  const web = await getServerSession(authOptions)
  if (!web) return null
  return {
    user: {
      id: web.user.id,
      orgId: web.user.orgId,
      role: web.user.role as RoleName,
      plan: web.user.plan ?? 'STARTER',
      // getPerms: superadmin → vše, chybějící perms (starý JWT, testy) → preset role
      perms: getPerms(web.user),
      isSuperAdmin: web.user.isSuperAdmin,
    },
  }
}

function permsOf(session: MobileSession): Permissions {
  return getPerms(session.user)
}

/**
 * Rozsah OP pro mobilní obchod: bez `obchodCiziOP` jen vlastní OP. Vrací
 * Prisma where fragment pro `deal` (nikdy null — bez obchodu nic nenajde,
 * requireObchodnikOrAdmin to už dřív odmítl 403).
 */
export function mobileDealScope(session: MobileSession): Record<string, unknown> {
  return dealScopeWhere(permsOf(session), session.user.id) ?? { id: '__none__' }
}

/** Technický modul (Felucia Tech): kdokoli, kdo vidí aspoň přiřazené zakázky. Returns 401/403 response or null if ok */
export function requireTechnikOrAdmin(session: MobileSession | null): NextResponse | null {
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (permsOf(session).zakazky === 'ZADNE' && permsOf(session).servis === 'ZADNY') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  return null
}

/** Obchodní modul (Felucia Sales): vyžaduje oprávnění `obchod` */
export function requireObchodnikOrAdmin(session: MobileSession | null): NextResponse | null {
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!permsOf(session).obchod) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  return null
}

/** Zakázka je v rozsahu uživatele (VSE = celá org, PRIRAZENE = technik/vedoucí/obchodník OP) */
export async function canAccessZakazka(
  session: MobileSession,
  zakazkaId: string,
): Promise<boolean> {
  const scope = zakazkyScopeWhere(permsOf(session), session.user.id)
  if (scope === null) return false
  const z = await prisma.zakazka.findFirst({
    where: { id: zakazkaId, orgId: session.user.orgId, ...scope },
    select: { id: true },
  })
  return !!z
}

/** Předávák: vlastní, nebo je jeho zakázka v rozsahu uživatele */
export async function canAccessPredavak(
  session: MobileSession,
  predavakId: string,
): Promise<boolean> {
  const p = await prisma.predavak.findFirst({
    where: { id: predavakId, orgId: session.user.orgId },
    select: { technikId: true, zakazkaId: true },
  })
  if (!p) return false
  if (p.technikId === session.user.id) return true
  return canAccessZakazka(session, p.zakazkaId)
}

/** Servisní zakázka je v rozsahu uživatele (VSE = celá org, VLASTNI = jen přiřazené) */
export async function canAccessServisniZakazka(
  session: MobileSession,
  zakazkaId: string,
): Promise<boolean> {
  const scope = servisScopeWhere(permsOf(session), session.user.id)
  if (scope === null) return false
  const z = await prisma.servisniZakazka.findFirst({
    where: { id: zakazkaId, orgId: session.user.orgId, ...scope },
    select: { id: true },
  })
  return !!z
}

/**
 * Archiv „Hotovo“ v appce Felucia Tech (2026-12-07, rozhodnutí Radka): dokončené zakázky
 * a servisy CELÉ firmy jsou pro techniky jen ke čtení (fotky, poznámky, zaměření — ceny nikdy),
 * aby se mohli podívat, jak co kolega udělal. Zápisy dál jen přes canAccess* (přidělené).
 */
export const ARCHIV_STAVY_ZAKAZKY = ['PREDANA', 'VYUCTOVANA', 'HOTOVO'] as const
export const ARCHIV_STAVY_SERVISU = ['DOKONCENA', 'VYUCTOVANA', 'UZAVRENA'] as const

/** where fragment pro archiv zakázek; null = uživatel zakázky nevidí vůbec */
export function archivZakazekWhere(session: MobileSession): Record<string, unknown> | null {
  if (permsOf(session).zakazky === 'ZADNE') return null
  return { stav: { in: [...ARCHIV_STAVY_ZAKAZKY] } }
}

/** where fragment pro archiv servisů; null = uživatel servis nevidí vůbec */
export function archivServisuWhere(session: MobileSession): Record<string, unknown> | null {
  if (permsOf(session).servis === 'ZADNY') return null
  return { stav: { in: [...ARCHIV_STAVY_SERVISU] } }
}

/**
 * Čtení zakázky: v rozsahu uživatele (plný přístup) nebo dokončená zakázka firmy (jenCteni).
 * null = žádný přístup.
 */
export async function readAccessZakazka(
  session: MobileSession,
  zakazkaId: string,
): Promise<{ jenCteni: boolean } | null> {
  if (await canAccessZakazka(session, zakazkaId)) return { jenCteni: false }
  const archiv = archivZakazekWhere(session)
  if (!archiv) return null
  const z = await prisma.zakazka.findFirst({
    where: { id: zakazkaId, orgId: session.user.orgId, ...archiv },
    select: { id: true },
  })
  return z ? { jenCteni: true } : null
}

/** Čtení servisní zakázky: v rozsahu uživatele, nebo dokončený servis firmy (jenCteni). */
export async function readAccessServisniZakazka(
  session: MobileSession,
  zakazkaId: string,
): Promise<{ jenCteni: boolean } | null> {
  if (await canAccessServisniZakazka(session, zakazkaId)) return { jenCteni: false }
  const archiv = archivServisuWhere(session)
  if (!archiv) return null
  const z = await prisma.servisniZakazka.findFirst({
    where: { id: zakazkaId, orgId: session.user.orgId, ...archiv },
    select: { id: true },
  })
  return z ? { jenCteni: true } : null
}

/** Composed address string from client fields */
export function klientAdresa(klient: { ulice?: string | null; mesto?: string | null; psc?: string | null }): string {
  return [klient.ulice, [klient.mesto, klient.psc].filter(Boolean).join(' ')].filter(Boolean).join(', ')
}

/**
 * Web uploads store photos as inline `data:` URIs; native app uploads store relative
 * `/uploads/...` paths. Only relative paths need the origin prepended — `http(s):` and
 * `data:` URIs are already self-contained and must pass through unchanged.
 */
export function toAbsoluteUrl(url: string | null | undefined, origin: string): string | null {
  if (!url) return null
  if (url.startsWith('http') || url.startsWith('data:')) return url
  // /uploads/* vyžaduje autorizaci (app/api/uploads) — RN Image cookie nemá, proto podepsaný odkaz
  return `${origin}${signUploadUrl(url)}`
}

/**
 * Kdo volá: appka posílá hlavičky X-App-Name / X-App-Platform / X-App-Version (felucia-tech od 2026-11).
 * Ukládá se do auditu u přihlášení a registrace push tokenu (audit APP_TECHNIK 0.1). Krátké, bez PII.
 */
export function klientAppky(req: Request): { app: string | null; platform: string | null; verze: string | null } {
  const h = (k: string) => {
    const v = req.headers.get(k)?.trim()
    return v ? v.slice(0, 40) : null
  }
  const ua = req.headers.get('user-agent') ?? ''
  const platform = h('x-app-platform') ?? (/okhttp|Android/i.test(ua) ? 'android' : /Darwin|CFNetwork|iPhone|iOS/i.test(ua) ? 'ios' : null)
  return { app: h('x-app-name'), platform, verze: h('x-app-version') }
}

/**
 * Poloha stavby z obchodního případu („Jsem na místě“ v appce Sales) pro navigaci
 * techniků — přesnější než adresa (parcela, novostavba bez čísla popisného).
 */
export function gpsStavby(op: { gpsLat: number | null; gpsLng: number | null } | null | undefined): { lat: number; lng: number } | null {
  return op && op.gpsLat != null && op.gpsLng != null ? { lat: op.gpsLat, lng: op.gpsLng } : null
}
