import { createHmac, timingSafeEqual } from 'crypto'
import { orgPrisma } from '@/lib/orgPrisma'
import { generatePdf } from '@/lib/pdf'
import { buildDokumentChrome } from '@/lib/dokumentyChrome'
import { orgLogoDataUrl } from '@/lib/quoteRenderer'
import { getOrgSettings } from '@/lib/orgSettings'
import { podpisToImgSrc } from '@/lib/podpisImage'
import { esc } from '@/lib/protokolPdfZaklad'
import { formatDate, formatDateTime } from '@/lib/format'

/**
 * Protokol o předání / vrácení pracovních pomůcek (nářadí) jako PDF.
 * Hardened cesta (generatePdf → hardenPdfPage), všechny hodnoty přes esc().
 */

const NADPIS = {
  PREDANI: 'Protokol o předání pracovních pomůcek',
  PREVOD: 'Protokol o převodu pracovních pomůcek',
  VRACENI: 'Protokol o vrácení pracovních pomůcek',
} as const

export async function renderNaradiProtokol(orgId: string, plan: string, protokolId: string) {
  const db = orgPrisma(orgId)
  const p = await db.naradiProtokol.findFirst({
    where: { id: protokolId, orgId },
    include: {
      polozky: { include: { naradi: { select: { vyrobce: true, model: true, kategorie: true } } } },
      odUser: { select: { jmeno: true } },
      komuUser: { select: { jmeno: true } },
      vytvoril: { select: { jmeno: true } },
    },
  })
  if (!p) return null
  const [org, settings, chrome] = await Promise.all([
    db.organization.findUnique({ where: { id: orgId }, select: { nazev: true, sidlo: true, ico: true, email: true, telefon: true, logo: true } }),
    getOrgSettings(orgId),
    buildDokumentChrome(orgId, plan),
  ])
  if (!org) return null
  const barva = /^#[0-9a-f]{6}$/i.test(settings.primaryColor ?? '') ? settings.primaryColor! : '#1B5E20'
  const logo = orgLogoDataUrl(org.logo)
  const podpis = podpisToImgSrc(p.podpisSvg)

  const predava = p.typ === 'PREDANI' ? org.nazev : p.odUser?.jmeno ?? '—'
  const prebira = p.typ === 'VRACENI' ? org.nazev : p.komuUser?.jmeno ?? '—'
  const podepisujici = p.typ === 'VRACENI' ? p.odUser?.jmeno : p.komuUser?.jmeno
  const text = p.typ === 'VRACENI'
    ? `Zaměstnanec vrací níže uvedené pracovní pomůcky zaměstnavateli. Svým podpisem potvrzuje, že je předal ve stavu odpovídajícím běžnému opotřebení, není-li uvedeno jinak.`
    : `Přebírající potvrzuje převzetí níže uvedených pracovních pomůcek do užívání pro výkon práce. Zavazuje se je používat k určenému účelu, chránit před poškozením, ztrátou a zneužitím a na vyzvání či při skončení pracovního poměru je vrátit. Ztrátu nebo poškození neprodleně oznámí zaměstnavateli.`

  const radky = p.polozky.map((x, i) => `<tr>
    <td>${i + 1}</td>
    <td><strong>${esc(x.nazev)}</strong>${[x.naradi.vyrobce, x.naradi.model].filter(Boolean).length ? `<br><span class="muted">${esc([x.naradi.vyrobce, x.naradi.model].filter(Boolean).join(' '))}</span>` : ''}</td>
    <td>${esc(x.vyrobniCislo ?? '—')}</td>
    <td>${esc(x.inventarniCislo ?? '—')}</td>
  </tr>`).join('')

  const html = `<!DOCTYPE html><html lang="cs"><head><meta charset="UTF-8"><title>${esc(p.cislo)}</title>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap');
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Inter', Arial, sans-serif; font-size: 10pt; line-height: 1.5; color: #111827; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid ${barva}; padding-bottom: 10px; margin-bottom: 18px; }
  header img { max-height: 48px; max-width: 180px; }
  .org { font-size: 8.5pt; color: #4b5563; text-align: right; }
  h1 { font-size: 15pt; margin-bottom: 2px; }
  .cislo { color: #6b7280; margin-bottom: 16px; }
  .strany { display: flex; gap: 16px; margin-bottom: 16px; }
  .strana { flex: 1; border: 1px solid #e5e7eb; border-radius: 6px; padding: 10px 12px; }
  .strana .k { font-size: 8pt; color: #6b7280; text-transform: uppercase; letter-spacing: .04em; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 16px; }
  th { background: ${barva}14; text-align: left; font-size: 8.5pt; padding: 6px 8px; border-bottom: 1px solid #d1d5db; }
  td { padding: 6px 8px; border-bottom: 1px solid #f3f4f6; vertical-align: top; }
  .muted { color: #6b7280; font-size: 8.5pt; }
  .text { margin-bottom: 18px; }
  .podpisy { display: flex; gap: 24px; margin-top: 24px; }
  .podpis { flex: 1; }
  .podpis .box { height: 70px; border-bottom: 1px solid #9ca3af; display: flex; align-items: flex-end; }
  .podpis img { max-height: 66px; max-width: 100%; }
  .stav { display: inline-block; padding: 2px 8px; border-radius: 10px; font-size: 8.5pt; font-weight: 600; background: ${p.stav === 'PODEPSANO' ? '#DCFCE7' : '#FEF3C7'}; color: ${p.stav === 'PODEPSANO' ? '#166534' : '#92400E'}; }
</style></head><body>
<header>
  <div>${logo ? `<img src="${logo}" alt="">` : `<strong>${esc(org.nazev)}</strong>`}</div>
  <div class="org"><strong>${esc(org.nazev)}</strong><br>${[org.sidlo, org.ico && `IČO ${org.ico}`, [org.telefon, org.email].filter(Boolean).join(' · ')].filter(Boolean).map(esc).join('<br>')}</div>
</header>
<h1>${esc(NADPIS[p.typ])}</h1>
<div class="cislo">${esc(p.cislo)} · vystaveno ${esc(formatDate(p.vytvoreno))} · <span class="stav">${p.stav === 'PODEPSANO' ? 'Podepsáno' : p.stav === 'ZRUSENO' ? 'Zrušeno' : 'Čeká na podpis'}</span></div>
<div class="strany">
  <div class="strana"><div class="k">Předává</div><strong>${esc(predava)}</strong></div>
  <div class="strana"><div class="k">Přebírá</div><strong>${esc(prebira)}</strong></div>
</div>
<table><thead><tr><th style="width:28px">#</th><th>Pomůcka / nářadí</th><th>Výrobní číslo</th><th>Inventární číslo</th></tr></thead><tbody>${radky}</tbody></table>
<p class="text">${esc(text)}</p>
${p.poznamka ? `<p class="text"><strong>Poznámka:</strong> ${esc(p.poznamka)}</p>` : ''}
<div class="podpisy">
  <div class="podpis"><div class="box"></div><div class="muted">Za zaměstnavatele: ${esc(p.vytvoril.jmeno)}</div></div>
  <div class="podpis"><div class="box">${podpis ? `<img src="${podpis}" alt="podpis">` : ''}</div>
    <div class="muted">${esc(p.podepsal || podepisujici || 'Zaměstnanec')}${p.podepsano ? ` · ${esc(formatDateTime(p.podepsano))}` : ''}</div></div>
</div>
</body></html>`
  const pdf = await generatePdf(html, chrome)
  return { pdf, filename: `${p.cislo}.pdf` }
}

// ── Podepsaný odkaz pro appku (systémový prohlížeč nemá Bearer token) ──────────

const PDF_TTL_SEC = 600

function hmac(userId: string, protokolId: string, exp: number) {
  const s = process.env.NEXTAUTH_SECRET
  if (!s) throw new Error('NEXTAUTH_SECRET chybí')
  return createHmac('sha256', s).update(`naradi:${userId}|${protokolId}|${exp}`).digest('base64url')
}

/** Relativní URL PDF protokolu platná 10 minut. */
export function signNaradiPdfUrl(userId: string, protokolId: string, now = Date.now()) {
  const exp = Math.floor(now / 1000) + PDF_TTL_SEC
  const q = new URLSearchParams({ u: userId, exp: String(exp), sig: hmac(userId, protokolId, exp) })
  return `/api/naradi/protokoly/${protokolId}/pdf?${q}`
}

export function verifyNaradiPdf(userId: string | null, protokolId: string, exp: string | null, sig: string | null, now = Date.now()) {
  if (!userId || !exp || !sig || !/^\d{1,12}$/.test(exp)) return false
  const e = Number(exp)
  if (e * 1000 < now) return false
  const a = Buffer.from(hmac(userId, protokolId, e))
  const b = Buffer.from(sig)
  return a.length === b.length && timingSafeEqual(a, b)
}
