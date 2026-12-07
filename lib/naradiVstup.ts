import type { NaradiStav } from '@prisma/client'
import { str, datum } from './vybavaApi'
import { VybavaError } from './vybava'

const STAVY: NaradiStav[] = ['OK', 'V_OPRAVE', 'ZTRACENO', 'VYRAZENO']

/** Validace polí nářadí z formuláře (web i mobil). `castecne` = PATCH (jen poslaná pole). */
export function naradiData(body: Record<string, unknown>, castecne: boolean, sCenou: boolean) {
  const data: Record<string, unknown> = {}
  const has = (k: string) => !castecne || k in body
  if (has('nazev')) {
    const nazev = str(body.nazev, 120)
    if (!nazev) throw new VybavaError('Vyplňte název nářadí')
    data.nazev = nazev
  }
  for (const k of ['kategorie', 'vyrobce', 'model', 'vyrobniCislo', 'inventarniCislo'] as const) {
    if (has(k)) data[k] = str(body[k], 80)
  }
  if (has('poznamka')) data.poznamka = str(body.poznamka, 1000)
  if (has('fotoUrl')) {
    const f = str(body.fotoUrl, 300)
    if (f && !f.startsWith('/uploads/')) throw new VybavaError('Neplatná fotka')
    data.fotoUrl = f
  }
  for (const k of ['porizeno', 'revizeDo'] as const) {
    if (has(k) && body[k] !== undefined) {
      const d = datum(body[k])
      if (d === undefined) throw new VybavaError('Neplatné datum')
      data[k] = d
    }
  }
  if (has('revizeInterval') && body.revizeInterval !== undefined) {
    const n = body.revizeInterval === null || body.revizeInterval === '' ? null : Number(body.revizeInterval)
    if (n !== null && (!Number.isInteger(n) || n < 1 || n > 120)) throw new VybavaError('Interval revize 1–120 měsíců')
    data.revizeInterval = n
  }
  if ('stav' in body && body.stav !== undefined) {
    if (!STAVY.includes(body.stav as NaradiStav)) throw new VybavaError('Neplatný stav')
    data.stav = body.stav
  }
  if (sCenou && 'porizovaciCena' in body) {
    const c = body.porizovaciCena === null || body.porizovaciCena === '' ? null : Number(body.porizovaciCena)
    if (c !== null && (!Number.isFinite(c) || c < 0)) throw new VybavaError('Neplatná cena')
    data.porizovaciCena = c
  }
  return data
}
