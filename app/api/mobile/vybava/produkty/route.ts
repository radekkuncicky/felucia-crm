import { NextResponse } from 'next/server'
import { orgPrisma } from '@/lib/orgPrisma'
import { najdiIdsBezDiakritiky } from '@/lib/clientSearch'
import { vybavaSession } from '@/lib/vybavaMobile'

export { OPTIONS } from '@/lib/vybavaMobile'

// GET /api/mobile/vybava/produkty?q= — katalog pro výběr materiálu (bez cen), max 40
export async function GET(req: Request) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId } = r.s
  const db = orgPrisma(orgId)
  const q = new URL(req.url).searchParams.get('q')?.trim() ?? ''
  const where: Record<string, unknown> = { orgId, aktivni: true }
  if (q) {
    const ids = await najdiIdsBezDiakritiky(db, orgId, 'product', q, 40)
    where.id = { in: ids ?? [] }
  }
  const produkty = await db.product.findMany({
    where,
    select: { id: true, kod: true, nazev: true, jednotka: true, produktovaRada: true },
    orderBy: [{ nazev: 'asc' }],
    take: 40,
  })
  return NextResponse.json({ produkty })
}
