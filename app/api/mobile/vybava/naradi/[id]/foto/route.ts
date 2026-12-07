import { NextResponse } from 'next/server'
import { writeFile, mkdir } from 'fs/promises'
import { join } from 'path'
import { orgPrisma } from '@/lib/orgPrisma'
import { checkImageUpload } from '@/lib/uploadSafety'
import { toAbsoluteUrl } from '@/lib/mobile-helpers'
import { vybavaSession } from '@/lib/vybavaMobile'

export { OPTIONS } from '@/lib/vybavaMobile'

const MAX_SIZE = 10 * 1024 * 1024

// POST /api/mobile/vybava/naradi/[id]/foto — multipart pole `foto` (vlastní nářadí technika, nebo správce)
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce } = r.s
  const db = orgPrisma(orgId)
  const n = await db.naradi.findFirst({ where: { id: params.id, orgId } })
  if (!n) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!jeSpravce && !(n.vlastnik === 'TECHNIK' && n.drzitelId === userId)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  let form: FormData
  try { form = await req.formData() } catch { return NextResponse.json({ error: 'Invalid form data' }, { status: 400 }) }
  const file = form.get('foto') as File | null
  if (!file) return NextResponse.json({ error: 'Chybí pole foto' }, { status: 400 })
  if (file.size > MAX_SIZE) return NextResponse.json({ error: 'Soubor je příliš velký (max 10 MB)' }, { status: 413 })
  const buffer = Buffer.from(await file.arrayBuffer())
  const img = checkImageUpload(buffer, ['png', 'jpg', 'webp', 'heic'])
  if (!img) return NextResponse.json({ error: 'Soubor není podporovaný obrázek (jpg, png, heic, webp)' }, { status: 415 })

  const dir = join(process.cwd(), 'public', 'uploads', orgId, 'naradi')
  await mkdir(dir, { recursive: true })
  const filename = `${n.id}-${Date.now()}.${img.ext}`
  await writeFile(join(dir, filename), buffer)
  const url = `/uploads/${orgId}/naradi/${filename}`
  await db.naradi.update({ where: { id: n.id }, data: { fotoUrl: url } })
  return NextResponse.json({ fotoUrl: toAbsoluteUrl(url, r.s.origin) }, { status: 201 })
}
