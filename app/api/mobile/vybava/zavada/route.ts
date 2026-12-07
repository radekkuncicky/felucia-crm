import { NextResponse } from 'next/server'
import { writeFile, mkdir } from 'fs/promises'
import { join } from 'path'
import { orgPrisma } from '@/lib/orgPrisma'
import { checkImageUpload } from '@/lib/uploadSafety'
import { vybavaSession, vozidloProAkci } from '@/lib/vybavaMobile'
import { vybavaChyba } from '@/lib/vybavaApi'
import { VybavaError } from '@/lib/vybava'
import { nahlasitZavadu, parseKm } from '@/lib/vozovyPark'

export { OPTIONS } from '@/lib/vybavaMobile'

const MAX_SIZE = 10 * 1024 * 1024

// POST /api/mobile/vybava/zavada — multipart: popis, km?, vozidloId?, foto? — nahlášení závady auta
export async function POST(req: Request) {
  const r = await vybavaSession(req)
  if (r.err) return r.err
  const { orgId, userId, jeSpravce } = r.s
  try {
    let form: FormData
    try { form = await req.formData() } catch { throw new VybavaError('Neplatná data formuláře') }
    const popis = String(form.get('popis') ?? '').trim().slice(0, 1000)
    if (popis.length < 3) throw new VybavaError('Popište závadu')
    const v = await vozidloProAkci(orgId, userId, jeSpravce, form.get('vozidloId') ?? undefined)
    const km = parseKm(form.get('km') ?? null)

    let fotoUrl: string | null = null
    const file = form.get('foto')
    if (file && typeof file !== 'string') {
      if (file.size > MAX_SIZE) throw new VybavaError('Fotka je příliš velká (max 10 MB)', 413)
      const buffer = Buffer.from(await file.arrayBuffer())
      const img = checkImageUpload(buffer, ['png', 'jpg', 'webp', 'heic'])
      if (!img) throw new VybavaError('Soubor není podporovaný obrázek (jpg, png, heic, webp)', 415)
      const dir = join(process.cwd(), 'public', 'uploads', orgId, 'vozidla')
      await mkdir(dir, { recursive: true })
      const filename = `${v.id}-${Date.now()}.${img.ext}`
      await writeFile(join(dir, filename), buffer)
      fotoUrl = `/uploads/${orgId}/vozidla/${filename}`
    }

    const ja = await orgPrisma(orgId).user.findFirst({ where: { id: userId, orgId }, select: { jmeno: true } })
    const z = await nahlasitZavadu(orgId, v.id, { popis, km, fotoUrl }, userId, ja?.jmeno ?? 'Technik')
    return NextResponse.json({ ok: true, id: z.id }, { status: 201 })
  } catch (e) {
    return vybavaChyba(e)
  }
}
