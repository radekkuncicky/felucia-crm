import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { orgPrisma } from '@/lib/orgPrisma'
import { NextResponse } from 'next/server'
import { getPerms, forbidden } from '@/lib/permissions'
import { readJson, vybavaChyba } from '@/lib/vybavaApi'
import { VybavaError } from '@/lib/vybava'
import { parseDen, parseKm, serializeParkVozidlo, TERMINY } from '@/lib/vozovyPark'

// PATCH /api/vozidla/[id]/park — údaje a termíny auta (VIN, rok, STK, pojištění, známka, servis) — sklad PLNY
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (getPerms(session.user).sklad !== 'PLNY') return forbidden()
  const { orgId } = session.user
  const db = orgPrisma(orgId)
  try {
    const v = await db.vozidlo.findFirst({ where: { id: params.id, orgId } })
    if (!v) throw new VybavaError('Vozidlo nenalezeno', 404)
    const body = await readJson(req)
    const data: Record<string, unknown> = {}
    for (const t of TERMINY) {
      const d = parseDen(body[t.key])
      if (d !== undefined) data[t.key] = d
    }
    if ('servisKm' in body) data.servisKm = parseKm(body.servisKm)
    if ('vin' in body) {
      const vin = typeof body.vin === 'string' ? body.vin.trim().toUpperCase().slice(0, 17) : ''
      data.vin = vin || null
    }
    if ('rokVyroby' in body) {
      const r = body.rokVyroby === '' || body.rokVyroby == null ? null : Number(body.rokVyroby)
      if (r != null && (!Number.isInteger(r) || r < 1950 || r > new Date().getFullYear() + 1)) throw new VybavaError('Neplatný rok výroby')
      data.rokVyroby = r
    }
    const u = await db.vozidlo.update({ where: { id: v.id }, data, include: { ridic: { select: { id: true, jmeno: true } } } })
    return NextResponse.json({ vozidlo: serializeParkVozidlo(u) })
  } catch (e) {
    return vybavaChyba(e)
  }
}
