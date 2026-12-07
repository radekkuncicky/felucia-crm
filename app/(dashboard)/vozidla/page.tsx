import { getServerSession } from 'next-auth'
import { redirect } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { orgPrisma } from '@/lib/orgPrisma'
import { getPerms, isTechnikView } from '@/lib/permissions'
import { PageHeader } from '@/components/ui/PageHeader'
import { serializeParkVozidlo } from '@/lib/vozovyPark'
import VozovyParkClient from './VozovyParkClient'

export const metadata = { title: 'Vozidla' }

/** Vozový park: auta firmy, nejbližší termíny (STK, pojištění, známka, servis), stav km, závady. */
export default async function VozidlaPage() {
  const session = await getServerSession(authOptions)
  if (!session) redirect('/auth/signin')
  const perms = getPerms(session.user)
  if (perms.sklad === 'ZADNY' || isTechnikView(perms)) redirect('/dashboard')

  const { orgId } = session.user
  const db = orgPrisma(orgId)
  const [vozidla, zavady, uzivatele] = await Promise.all([
    db.vozidlo.findMany({ where: { orgId }, include: { ridic: { select: { id: true, jmeno: true } } }, orderBy: [{ aktivni: 'desc' }, { nazev: 'asc' }] }),
    db.vozidloZavada.groupBy({ by: ['vozidloId'], where: { orgId, stav: 'OTEVRENA' }, _count: true }),
    db.user.findMany({ where: { orgId, aktivni: true }, select: { id: true, jmeno: true }, orderBy: { jmeno: 'asc' } }),
  ])
  const zavadyMap = new Map(zavady.map(z => [z.vozidloId, z._count]))

  return (
    <div className="space-y-6">
      <PageHeader
        title="Vozidla"
        description="Termíny aut na jednom místě — STK, pojištění, dálniční známka a servis. Upozornění chodí řidiči i správcům 30 a 14 dní předem a v den propadnutí."
      />
      <VozovyParkClient
        vozidla={vozidla.map(v => ({ ...serializeParkVozidlo(v), zavady: zavadyMap.get(v.id) ?? 0 }))}
        uzivatele={uzivatele}
        canEdit={perms.sklad === 'PLNY'}
      />
    </div>
  )
}
