import { getServerSession } from 'next-auth'
import { notFound, redirect } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { orgPrisma } from '@/lib/orgPrisma'
import { getPerms, isTechnikView } from '@/lib/permissions'
import { signUploadUrl } from '@/lib/uploadSign'
import { serializeParkVozidlo, serializeZavada, zavadaInclude } from '@/lib/vozovyPark'
import KartaVozidla from './KartaVozidla'

export const metadata = { title: 'Vozidlo' }

export default async function VozidloPage({ params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) redirect('/auth/signin')
  const perms = getPerms(session.user)
  if (perms.sklad === 'ZADNY' || isTechnikView(perms)) redirect('/dashboard')

  const { orgId } = session.user
  const db = orgPrisma(orgId)
  const v = await db.vozidlo.findFirst({ where: { id: params.id, orgId }, include: { ridic: { select: { id: true, jmeno: true } } } })
  if (!v) notFound()
  const [km, zavady, uzivatele] = await Promise.all([
    db.vozidloKm.findMany({ where: { orgId, vozidloId: v.id }, include: { zadal: { select: { jmeno: true } } }, orderBy: { vytvoreno: 'desc' }, take: 20 }),
    db.vozidloZavada.findMany({ where: { orgId, vozidloId: v.id }, include: zavadaInclude, orderBy: [{ stav: 'asc' }, { vytvoreno: 'desc' }], take: 50 }),
    db.user.findMany({ where: { orgId, aktivni: true }, select: { id: true, jmeno: true }, orderBy: { jmeno: 'asc' } }),
  ])

  return (
    <KartaVozidla
      vozidlo={serializeParkVozidlo(v)}
      km={km.map(k => ({ id: k.id, km: k.km, kdo: k.zadal?.jmeno ?? null, vytvoreno: k.vytvoreno.toISOString() }))}
      zavady={zavady.map(z => serializeZavada(z, signUploadUrl))}
      uzivatele={uzivatele}
      canEdit={perms.sklad === 'PLNY'}
    />
  )
}
