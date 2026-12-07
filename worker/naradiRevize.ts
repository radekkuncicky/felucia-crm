import type { PrismaClient } from '@prisma/client'
import { sendPushToUsers } from '../lib/push'
import { listUsersWithPermValue } from '../lib/zakazkyHelpers'
import { formatDate } from '../lib/format'

export const REVIZE_PREDEM_DNI = 14

/**
 * Revize nářadí (výbava technika): 1× denně ráno. Upozorní držitele (bell + push)
 * a správce skladu (bell) 14 dní před termínem revize a v den, kdy revize propadá.
 * Jen dva konkrétní dny → bez denního spamu a bez značky v DB.
 * Worker jede pod owner rolí (bare prisma), stejně jako ostatní sweepy.
 */
export async function sweepRevizeNaradi(prisma: PrismaClient, now = new Date()): Promise<number> {
  const den = (posun: number) => {
    const d = new Date(now)
    d.setHours(0, 0, 0, 0)
    d.setDate(d.getDate() + posun)
    return d
  }
  const okna = [
    { od: den(REVIZE_PREDEM_DNI), do: den(REVIZE_PREDEM_DNI + 1), text: (n: string, d: Date) => `Za ${REVIZE_PREDEM_DNI} dní (${formatDate(d)}) končí revize: ${n}` },
    { od: den(0), do: den(1), text: (n: string) => `Dnes končí revize: ${n} — domluv kontrolu` },
  ]
  let odeslano = 0
  for (const o of okna) {
    const naradi = await prisma.naradi.findMany({
      where: { revizeDo: { gte: o.od, lt: o.do }, stav: { in: ['OK', 'V_OPRAVE'] } },
      select: { id: true, orgId: true, nazev: true, inventarniCislo: true, revizeDo: true, drzitelId: true, vlastnik: true },
    })
    const spravciCache = new Map<string, { id: string }[]>()
    for (const n of naradi) {
      const nazev = n.inventarniCislo ? `${n.nazev} (${n.inventarniCislo})` : n.nazev
      const zprava = o.text(nazev, n.revizeDo!)
      const prijemci = new Set<string>()
      if (n.drzitelId) prijemci.add(n.drzitelId)
      if (n.vlastnik === 'FIRMA') {
        if (!spravciCache.has(n.orgId)) spravciCache.set(n.orgId, await listUsersWithPermValue(n.orgId, 'sklad', 'PLNY'))
        for (const u of spravciCache.get(n.orgId)!) prijemci.add(u.id)
      }
      if (!prijemci.size) continue
      await prisma.notification.createMany({
        data: Array.from(prijemci).map(userId => ({ orgId: n.orgId, userId, typ: 'NARADI_REVIZE', zprava, url: '/sklad?tab=naradi' })),
      })
      if (n.drzitelId) {
        await sendPushToUsers(n.orgId, [n.drzitelId], { title: 'Revize nářadí', body: zprava, data: { type: 'vybava', tab: 'naradi' } })
      }
      odeslano++
    }
  }
  return odeslano
}
