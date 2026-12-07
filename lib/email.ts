import nodemailer from 'nodemailer'
import { prisma } from './prisma'
import { decryptSecret } from './secretCrypto'

/** Bez SMTP_HOST je globální odesílání emailů vypnuté (stejný princip jako Sentry DSN) */
export function isEmailConfigured() {
  return !!process.env.SMTP_HOST
}

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT ?? 587),
  secure: process.env.SMTP_PORT === '465',
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
})

export async function sendEmail(to: string, subject: string, html: string) {
  await transporter.sendMail({
    from: process.env.SMTP_FROM ?? 'FELUCIA CRM <noreply@felucia.io>',
    to,
    subject,
    html,
  })
}

// ─── Per-org odesílání (nastavení v /settings/email) ─────────────────────────

export interface OrgSmtpConfig {
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  smtpUser: string
  smtpPass: string
  fromName: string | null
  fromEmail: string
}

export function orgTransporter(cfg: OrgSmtpConfig) {
  return nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpSecure,
    auth: { user: cfg.smtpUser, pass: cfg.smtpPass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
  })
}

export function orgFromHeader(cfg: OrgSmtpConfig) {
  return cfg.fromName ? `${cfg.fromName} <${cfg.fromEmail}>` : cfg.fromEmail
}

/** Holá adresa z SMTP_FROM („Jméno <adresa>" i samotná adresa) */
export function systemFromAddress(): string {
  const raw = process.env.SMTP_FROM ?? 'FELUCIA CRM <noreply@felucia.io>'
  const m = raw.match(/<([^>]+)>/)
  return m ? m[1] : raw
}

/** Identita organizace pro centrální bránu: jméno do From, Reply-To na firemní schránku */
export interface OrgEmailIdentity {
  fromName: string | null
  replyTo: string | null
}

// Bare prisma záměrně: volá se i z workeru a lib kódu bez orgPrisma kontextu,
// orgId sem vždy přichází ze session/serverové logiky, ne od klienta.
async function getOrgSmtpConfig(orgId: string): Promise<OrgSmtpConfig | null> {
  const s = await prisma.orgEmailSettings.findUnique({ where: { orgId } })
  if (!s || s.rezim !== 'VLASTNI_SMTP' || !s.smtpHost || !s.smtpUser || !s.smtpPassEnc) return null
  return {
    smtpHost: s.smtpHost,
    smtpPort: s.smtpPort,
    smtpSecure: s.smtpSecure,
    smtpUser: s.smtpUser,
    smtpPass: decryptSecret(s.smtpPassEnc),
    fromName: s.fromName,
    fromEmail: s.fromEmail,
  }
}

/** Jméno + Reply-To pro režim FELUCIA; bez nastavení spadne na název organizace */
export async function getOrgEmailIdentity(orgId: string): Promise<OrgEmailIdentity> {
  const s = await prisma.orgEmailSettings.findUnique({ where: { orgId } })
  if (s) return { fromName: s.fromName, replyTo: s.fromEmail || null }
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { nazev: true } })
  return { fromName: org?.nazev ?? null, replyTo: null }
}

/** Org má funkční vlastní SMTP, nebo existuje globální brána */
export async function isOrgEmailConfigured(orgId: string): Promise<boolean> {
  if (isEmailConfigured()) return true
  const s = await prisma.orgEmailSettings.findUnique({ where: { orgId } })
  return !!(s && s.rezim === 'VLASTNI_SMTP' && s.smtpHost && s.smtpUser && s.smtpPassEnc)
}

export interface EmailAttachment {
  filename: string
  content: Buffer
}

/**
 * Odešle e-mail „za firmu": přes vlastní SMTP organizace (rezim VLASTNI_SMTP),
 * jinak přes centrální bránu (SMTP_* z .env) s identitou organizace —
 * From nese jméno firmy na systémové adrese, Reply-To míří do firemní schránky,
 * takže odpovědi klientů jdou přímo tenantovi. Bez obojího vyhodí chybu —
 * volající má předem kontrolovat isOrgEmailConfigured().
 */
export async function sendOrgEmail(
  orgId: string,
  to: string,
  subject: string,
  html: string,
  attachments?: EmailAttachment[]
) {
  const cfg = await getOrgSmtpConfig(orgId)
  if (cfg) {
    await orgTransporter(cfg).sendMail({ from: orgFromHeader(cfg), to, subject, html, attachments })
    return
  }
  if (!isEmailConfigured()) {
    throw new Error('Odesílání e-mailů není nastaveno (org SMTP ani globální SMTP_HOST)')
  }
  const identity = await getOrgEmailIdentity(orgId)
  await transporter.sendMail({
    from: identity.fromName
      ? { name: identity.fromName, address: systemFromAddress() }
      : process.env.SMTP_FROM ?? 'FELUCIA CRM <noreply@felucia.io>',
    ...(identity.replyTo ? { replyTo: identity.replyTo } : {}),
    to,
    subject,
    html,
    attachments,
  })
}

/** Escapování hodnot z tenant dat (jméno klienta, název firmy…) v HTML e-mailu */
function escHtml(v: unknown): string {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
/** Barva do inline CSS jen ve tvaru #rrggbb, jinak výchozí */
function safeColor(c: unknown, fallback = '#4CAF50'): string {
  return typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : fallback
}

function emailLayout(content: string) {
  return `<!DOCTYPE html>
<html lang="cs">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>FELUCIA CRM</title>
</head>
<body style="margin:0;padding:0;background:#f4f6fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6fb;padding:40px 20px;">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 2px 16px rgba(0,0,0,.08);">
        <!-- Header -->
        <tr>
          <td style="background:#1A2E1B;padding:24px 32px;text-align:center;">
            <div style="display:inline-flex;align-items:center;gap:10px;">
              <div style="background:#4CAF50;border-radius:8px;width:36px;height:36px;display:inline-block;vertical-align:middle;text-align:center;line-height:36px;">
                <span style="font-size:18px;font-weight:900;color:#fff;">F</span>
              </div>
              <span style="color:#fff;font-size:20px;font-weight:700;vertical-align:middle;margin-left:8px;">FELUCIA CRM</span>
            </div>
          </td>
        </tr>
        <!-- Content -->
        <tr>
          <td style="padding:32px;">
            ${content}
          </td>
        </tr>
        <!-- Footer -->
        <tr>
          <td style="background:#f8f9fc;padding:20px 32px;text-align:center;border-top:1px solid #e8ecf4;">
            <p style="margin:0;color:#9aa3b2;font-size:12px;">
              Tento email byl odeslán automaticky systémem FELUCIA CRM.<br/>
              Pokud jste tuto akci neprovedli, ignorujte tento email.
            </p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
}

export function emailResetPassword(jmeno: string, url: string) {
  return emailLayout(`
    <h2 style="margin:0 0 8px;color:#1A2744;font-size:22px;">Obnova hesla</h2>
    <p style="color:#6b7280;margin:0 0 24px;">Dobrý den, <strong>${escHtml(jmeno)}</strong>.</p>
    <p style="color:#374151;margin:0 0 24px;">Obdrželi jsme žádost o obnovu hesla pro váš účet. Klikněte na tlačítko níže pro nastavení nového hesla.</p>
    <div style="text-align:center;margin:32px 0;">
      <a href="${url}" style="display:inline-block;background:#4CAF50;color:#fff;font-weight:700;font-size:15px;padding:14px 32px;border-radius:10px;text-decoration:none;">
        Nastavit nové heslo
      </a>
    </div>
    <p style="color:#9aa3b2;font-size:13px;margin:0;">Odkaz je platný <strong>1 hodinu</strong>. Pokud jste obnovu hesla nepožadovali, tento email ignorujte.</p>
  `)
}

/** Zelené tlačítko Felucie do e-mailu */
function felBtn(url: string, text: string) {
  return `<div style="text-align:center;margin:28px 0;">
      <a href="${url}" style="display:inline-block;background:#4CAF50;color:#fff;font-weight:700;font-size:15px;padding:14px 32px;border-radius:10px;text-decoration:none;">${escHtml(text)}</a>
    </div>`
}

/**
 * Pozvánka nového uživatele (všechny role): kdo a kam zve, přihlašovací e-mail,
 * odkaz na nastavení hesla. Technik navíc dostane odkaz na appku Felucia Tech.
 */
export function emailPozvanka(p: {
  jmeno: string
  orgNazev: string
  kdoZve?: string | null
  roleLabel: string
  email: string
  url: string
  loginUrl: string
  platnostDni: number
  appUrl?: string | null
}) {
  return emailLayout(`
    <h2 style="margin:0 0 8px;color:#1A2E1B;font-size:22px;">Pozvánka do ${escHtml(p.orgNazev)}</h2>
    <p style="color:#6b7280;margin:0 0 20px;">Dobrý den, <strong>${escHtml(p.jmeno)}</strong>.</p>
    <p style="color:#374151;margin:0 0 16px;">${p.kdoZve ? `<strong>${escHtml(p.kdoZve)}</strong> vás zve` : 'Byli jste pozváni'} do CRM firmy <strong>${escHtml(p.orgNazev)}</strong> ve Felucii (role: ${escHtml(p.roleLabel)}).</p>
    <p style="color:#374151;margin:0 0 4px;">Stačí si nastavit heslo — pak jste rovnou přihlášeni:</p>
    ${felBtn(p.url, 'Nastavit heslo a začít')}
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#F4FAF4;border:1px solid #C8E6C9;border-radius:10px;margin:0 0 20px;">
      <tr><td style="padding:14px 18px;font-size:14px;color:#1A2E1B;line-height:1.7;">
        Přihlašovací e-mail: <strong>${escHtml(p.email)}</strong><br/>
        Adresa CRM: <a href="${p.loginUrl}" style="color:#2E7D32;">${escHtml(p.loginUrl.replace(/^https?:\/\//, ''))}</a>
      </td></tr>
    </table>
    ${p.appUrl ? `
    <p style="color:#374151;margin:0 0 4px;">V terénu pracujete v mobilní aplikaci <strong>Felucia Tech</strong> — po nastavení hesla si ji stáhněte a přihlaste se stejným e-mailem a heslem:</p>
    ${felBtn(p.appUrl, 'Stáhnout Felucia Tech')}
    ` : ''}
    <p style="color:#9aa3b2;font-size:13px;margin:0;">Odkaz platí <strong>${p.platnostDni} dní</strong>. Když vyprší, požádejte ${p.kdoZve ? escHtml(p.kdoZve) : 'správce firmy'} o nový, nebo použijte „Zapomněli jste heslo?“ na přihlašovací stránce.</p>
  `)
}

/** Odkaz na nové heslo, který poslal správce firmy (ne uživatel sám) */
export function emailResetOdSpravce(p: { jmeno: string; orgNazev: string; kdo?: string | null; url: string; platnostHodin: number }) {
  return emailLayout(`
    <h2 style="margin:0 0 8px;color:#1A2E1B;font-size:22px;">Nastavení nového hesla</h2>
    <p style="color:#6b7280;margin:0 0 20px;">Dobrý den, <strong>${escHtml(p.jmeno)}</strong>.</p>
    <p style="color:#374151;margin:0 0 4px;">${p.kdo ? `<strong>${escHtml(p.kdo)}</strong>` : 'Správce'} z firmy <strong>${escHtml(p.orgNazev)}</strong> vám posílá odkaz na nastavení nového hesla do Felucie:</p>
    ${felBtn(p.url, 'Nastavit nové heslo')}
    <p style="color:#9aa3b2;font-size:13px;margin:0;">Odkaz platí <strong>${p.platnostHodin} h</strong> a jde použít jednou. Dokud ho nepoužijete, staré heslo platí dál.</p>
  `)
}

export function emailTechnikInvite(jmeno: string, setPasswordUrl: string, appDownloadUrl?: string) {
  return emailLayout(`
    <h2 style="margin:0 0 8px;color:#1A2744;font-size:22px;">Vítejte ve FELUCIA — appka pro techniky</h2>
    <p style="color:#6b7280;margin:0 0 24px;">Dobrý den, <strong>${escHtml(jmeno)}</strong>.</p>
    <p style="color:#374151;margin:0 0 24px;">Byl vám založen přístup do mobilní aplikace <strong>Felucia Tech</strong> pro techniky v terénu. Nejdřív si nastavte heslo:</p>
    <div style="text-align:center;margin:32px 0;">
      <a href="${setPasswordUrl}" style="display:inline-block;background:#4CAF50;color:#fff;font-weight:700;font-size:15px;padding:14px 32px;border-radius:10px;text-decoration:none;">
        Nastavit heslo
      </a>
    </div>
    <p style="color:#9aa3b2;font-size:13px;margin:0 0 24px;">Odkaz je platný <strong>7 dní</strong>.</p>
    ${appDownloadUrl ? `
    <p style="color:#374151;margin:0 0 16px;">Poté si stáhněte aplikaci a přihlaste se e-mailem a heslem, které jste si právě nastavili:</p>
    <div style="text-align:center;margin:0 0 24px;">
      <a href="${appDownloadUrl}" style="display:inline-block;background:#1A2744;color:#fff;font-weight:700;font-size:15px;padding:14px 32px;border-radius:10px;text-decoration:none;">
        Stáhnout aplikaci Felucia Tech
      </a>
    </div>
    ` : `
    <p style="color:#374151;margin:0 0 24px;">Odkaz na stažení aplikace Felucia Tech vám zašleme samostatně.</p>
    `}
  `)
}

export function emailMagicLink(jmeno: string, url: string) {
  return emailLayout(`
    <h2 style="margin:0 0 8px;color:#1A2744;font-size:22px;">Přihlásit se do FELUCIA CRM</h2>
    <p style="color:#6b7280;margin:0 0 24px;">Dobrý den, <strong>${escHtml(jmeno)}</strong>.</p>
    <p style="color:#374151;margin:0 0 24px;">Kliknutím na tlačítko níže se okamžitě přihlásíte do systému — bez zadání hesla.</p>
    <div style="text-align:center;margin:32px 0;">
      <a href="${url}" style="display:inline-block;background:#4CAF50;color:#fff;font-weight:700;font-size:15px;padding:14px 32px;border-radius:10px;text-decoration:none;">
        Přihlásit se do CRM
      </a>
    </div>
    <p style="color:#9aa3b2;font-size:13px;margin:0;">Odkaz je platný <strong>15 minut</strong> a lze jej použít pouze jednou.</p>
  `)
}

/** Potvrzení e-mailu po registraci firmy — bez kliknutí se zakladatel do CRM nepřihlásí */
export function emailOvereni(p: { jmeno: string; orgNazev: string; url: string; adresa: string; platnostHodin: number }) {
  return emailLayout(`
    <h2 style="margin:0 0 8px;color:#1A2E1B;font-size:22px;">Potvrďte svůj e-mail</h2>
    <p style="color:#6b7280;margin:0 0 20px;">Dobrý den, <strong>${escHtml(p.jmeno)}</strong>.</p>
    <p style="color:#374151;margin:0 0 4px;">děkujeme za registraci firmy <strong>${escHtml(p.orgNazev)}</strong> ve Felucii. Poslední krok — potvrďte, že tahle adresa patří vám. Kliknutím se rovnou přihlásíte a začnete s nastavením:</p>
    ${felBtn(p.url, 'Potvrdit e-mail a začít')}
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#F4FAF4;border:1px solid #C8E6C9;border-radius:10px;margin:0 0 20px;">
      <tr><td style="padding:14px 18px;font-size:14px;color:#1A2E1B;line-height:1.7;">
        Adresa vašeho CRM: <strong>${escHtml(p.adresa)}</strong>
      </td></tr>
    </table>
    <p style="color:#9aa3b2;font-size:13px;margin:0;">Odkaz platí <strong>${p.platnostHodin} hodin</strong>. Když vyprší, přihlaste se e-mailem a heslem — nabídneme vám poslat nový. Pokud jste se ve Felucii neregistrovali, e-mail ignorujte.</p>
  `)
}

export function emailWelcome(jmeno: string, slug: string, loginUrl: string) {
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || 'felucia.io'
  return emailLayout(`
    <h2 style="margin:0 0 8px;color:#1A2744;font-size:22px;">Vítejte v FELUCIA CRM! 🎉</h2>
    <p style="color:#6b7280;margin:0 0 24px;">Dobrý den, <strong>${escHtml(jmeno)}</strong>.</p>
    <p style="color:#374151;margin:0 0 16px;">Váš účet byl úspěšně vytvořen a je připraven k použití.</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8f9fc;border-radius:10px;margin:0 0 24px;">
      <tr>
        <td style="padding:16px 20px;">
          <p style="margin:0 0 6px;color:#9aa3b2;font-size:12px;text-transform:uppercase;letter-spacing:.05em;">Vaše subdoména</p>
          <p style="margin:0;color:#1A2744;font-size:16px;font-weight:700;">${slug}.${rootDomain}</p>
        </td>
      </tr>
    </table>
    <div style="text-align:center;margin:32px 0;">
      <a href="${loginUrl}" style="display:inline-block;background:#4CAF50;color:#fff;font-weight:700;font-size:15px;padding:14px 32px;border-radius:10px;text-decoration:none;">
        Přihlásit se do CRM
      </a>
    </div>
    <p style="color:#374151;margin:0 0 8px;">Co dělat jako první:</p>
    <ul style="color:#374151;margin:0 0 24px;padding-left:20px;line-height:1.8;">
      <li>Importujte produktový katalog</li>
      <li>Přidejte členy týmu</li>
      <li>Vytvořte první obchodní případ</li>
    </ul>
    <p style="color:#9aa3b2;font-size:13px;margin:0;">
      Potřebujete pomoc? Napište nám na
      <a href="mailto:info@felucia.io" style="color:#2E7D32;">info@felucia.io</a>
    </p>
  `)
}

export function emailActivityReminder(p: {
  jmeno: string
  typLabel: string
  popis: string | null
  klient: string
  kontextLabel: string
  kontext: string | null
  termin: string
  url: string
}) {
  const label = (t: string) =>
    `<p style="margin:0 0 6px;color:#9aa3b2;font-size:12px;text-transform:uppercase;letter-spacing:.05em;">${t}</p>`
  return emailLayout(`
    <h2 style="margin:0 0 8px;color:#1A2744;font-size:22px;">⏰ Připomínka aktivity</h2>
    <p style="color:#6b7280;margin:0 0 24px;">Dobrý den, <strong>${escHtml(p.jmeno)}</strong>.</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8f9fc;border-radius:10px;margin:0 0 24px;">
      <tr>
        <td style="padding:16px 20px;">
          ${label('Aktivita')}
          <p style="margin:0 0 ${p.popis ? '4px' : '12px'};color:#1A2744;font-size:16px;font-weight:700;">${escHtml(p.typLabel)}</p>
          ${p.popis ? `<p style="margin:0 0 12px;color:#1A2744;font-size:14px;white-space:pre-wrap;">${escHtml(p.popis)}</p>` : ''}
          ${p.klient ? `${label('Klient')}<p style="margin:0 0 12px;color:#1A2744;font-size:16px;font-weight:700;">${escHtml(p.klient)}</p>` : ''}
          ${p.kontext ? `${label(escHtml(p.kontextLabel))}<p style="margin:0 0 12px;color:#1A2744;font-size:14px;">${escHtml(p.kontext)}</p>` : ''}
          ${label('Termín')}
          <p style="margin:0;color:#1A2744;font-size:14px;">${escHtml(p.termin)}</p>
        </td>
      </tr>
    </table>
    <div style="text-align:center;margin:32px 0;">
      <a href="${escHtml(p.url)}" style="display:inline-block;background:#4CAF50;color:#fff;font-weight:700;font-size:15px;padding:14px 32px;border-radius:10px;text-decoration:none;">
        Otevřít v CRM
      </a>
    </div>
  `)
}

/** Pondělní souhrn KPI vedení (docs/kpi-vedeni, R18) */
export function emailKpiTydenniSouhrn(p: {
  jmeno: string
  orgNazev: string
  radky: { nazev: string; hodnota: string; cil: string; stav: string; barva: string; url: string }[]
  url: string
}) {
  const radky = p.radky.map(r => `
      <tr>
        <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;">
          <span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${safeColor(r.barva)};margin-right:8px;"></span>
          <a href="${escHtml(r.url)}" style="color:#1A2744;font-weight:600;text-decoration:none;">${escHtml(r.nazev)}</a>
        </td>
        <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;color:#1A2744;font-weight:700;white-space:nowrap;">${escHtml(r.hodnota)}</td>
        <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;color:#6b7280;font-size:13px;">${escHtml(r.cil)}<br/>${escHtml(r.stav)}</td>
      </tr>`).join('')
  return emailLayout(`
    <h2 style="margin:0 0 8px;color:#1A2744;font-size:22px;">KPI vedení — týdenní souhrn</h2>
    <p style="color:#6b7280;margin:0 0 24px;">Dobrý den, <strong>${escHtml(p.jmeno)}</strong>, přehled za ${escHtml(p.orgNazev)}.</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8f9fc;border-radius:10px;margin:0 0 24px;font-size:14px;">
      ${radky}
    </table>
    <div style="text-align:center;margin:32px 0;">
      <a href="${escHtml(p.url)}" style="display:inline-block;background:#4CAF50;color:#fff;font-weight:700;font-size:15px;padding:14px 32px;border-radius:10px;text-decoration:none;">
        Otevřít KPI v CRM
      </a>
    </div>
  `)
}

// ─── E-maily klientům (branding organizace, ne Felucia) ─────────────────────

function orgEmailLayout(orgNazevRaw: string, primaryColorRaw: string, content: string) {
  const orgNazev = escHtml(orgNazevRaw)
  const primaryColor = safeColor(primaryColorRaw)
  return `<!DOCTYPE html>
<html lang="cs">
<head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /></head>
<body style="margin:0;padding:0;background:#f4f6fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6fb;padding:40px 20px;">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 2px 16px rgba(0,0,0,.08);">
        <tr>
          <td style="padding:24px 32px;border-bottom:3px solid ${primaryColor};">
            <span style="color:#1a1a2e;font-size:19px;font-weight:700;">${orgNazev}</span>
          </td>
        </tr>
        <tr><td style="padding:32px;">${content}</td></tr>
        <tr>
          <td style="background:#f8f9fc;padding:18px 32px;text-align:center;border-top:1px solid #e8ecf4;">
            <p style="margin:0;color:#9aa3b2;font-size:12px;">Tento e-mail byl odeslán automaticky. Pokud vám nepatří, ignorujte ho.</p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
}

export function emailPodpisSmlouvy(params: {
  orgNazev: string
  primaryColor: string
  klientJmeno: string
  cisloSmlouvy: string
  url: string
  platnostDni: number
}) {
  const { orgNazev, primaryColor: primaryColorRaw, klientJmeno, cisloSmlouvy, url, platnostDni } = params
  const primaryColor = safeColor(primaryColorRaw)
  return orgEmailLayout(orgNazev, primaryColor, `
    <h2 style="margin:0 0 8px;color:#1a1a2e;font-size:21px;">Smlouva k podpisu</h2>
    <p style="color:#6b7280;margin:0 0 24px;">Dobrý den, <strong>${escHtml(klientJmeno)}</strong>.</p>
    <p style="color:#374151;margin:0 0 8px;">Společnost <strong>${escHtml(orgNazev)}</strong> vám zasílá smlouvu
    <strong>č. ${escHtml(cisloSmlouvy)}</strong> k elektronickému podpisu.</p>
    <p style="color:#374151;margin:0 0 24px;">Po kliknutí na tlačítko vám na váš telefon přijde ověřovací kód —
    po jeho zadání si smlouvu přečtete a podepíšete přímo v telefonu nebo počítači. Zabere to jen pár minut.</p>
    <div style="text-align:center;margin:32px 0;">
      <a href="${url}" style="display:inline-block;background:${primaryColor};color:#fff;font-weight:700;font-size:15px;padding:14px 32px;border-radius:10px;text-decoration:none;">
        Zobrazit a podepsat smlouvu
      </a>
    </div>
    <p style="color:#9aa3b2;font-size:13px;margin:0;">Odkaz je platný <strong>${platnostDni} dní</strong> a je určen jen vám.
    Máte-li ke smlouvě dotaz nebo výhradu, kontaktujte nás — rádi ji upravíme.</p>
  `)
}

export function emailPodpisPripominka(params: {
  orgNazev: string
  primaryColor: string
  klientJmeno: string
  cisloSmlouvy: string
  url: string
  platnostDo: string
}) {
  const { orgNazev, primaryColor: primaryColorRaw, klientJmeno, cisloSmlouvy, url, platnostDo } = params
  const primaryColor = safeColor(primaryColorRaw)
  return orgEmailLayout(orgNazev, primaryColor, `
    <h2 style="margin:0 0 8px;color:#1a1a2e;font-size:21px;">Smlouva stále čeká na podpis</h2>
    <p style="color:#6b7280;margin:0 0 24px;">Dobrý den, <strong>${escHtml(klientJmeno)}</strong>.</p>
    <p style="color:#374151;margin:0 0 24px;">Jen připomínáme, že smlouva <strong>č. ${escHtml(cisloSmlouvy)}</strong>
    od společnosti <strong>${escHtml(orgNazev)}</strong> čeká na váš elektronický podpis. Zabere to jen pár minut.</p>
    <div style="text-align:center;margin:32px 0;">
      <a href="${url}" style="display:inline-block;background:${primaryColor};color:#fff;font-weight:700;font-size:15px;padding:14px 32px;border-radius:10px;text-decoration:none;">
        Zobrazit a podepsat smlouvu
      </a>
    </div>
    <p style="color:#9aa3b2;font-size:13px;margin:0;">Odkaz platí do <strong>${platnostDo}</strong>.
    Máte-li ke smlouvě dotaz nebo výhradu, kontaktujte nás — rádi ji upravíme.</p>
  `)
}

export function emailSmlouvaPodepsana(params: {
  orgNazev: string
  primaryColor: string
  jmeno: string
  cisloSmlouvy: string
}) {
  const { orgNazev, primaryColor: primaryColorRaw, jmeno, cisloSmlouvy } = params
  const primaryColor = safeColor(primaryColorRaw)
  return orgEmailLayout(orgNazev, primaryColor, `
    <h2 style="margin:0 0 8px;color:#1a1a2e;font-size:21px;">Smlouva podepsána ✓</h2>
    <p style="color:#6b7280;margin:0 0 24px;">Dobrý den, <strong>${escHtml(jmeno)}</strong>.</p>
    <p style="color:#374151;margin:0 0 12px;">Smlouva <strong>č. ${escHtml(cisloSmlouvy)}</strong> byla úspěšně elektronicky podepsána.</p>
    <p style="color:#374151;margin:0 0 24px;">Podepsané vyhotovení najdete v příloze tohoto e-mailu. Doporučujeme si ho uložit.</p>
  `)
}

export function emailPodpisVyzadan(params: {
  orgNazev: string
  primaryColor: string
  zmocnenecJmeno: string
  zadatelJmeno: string
  cisloSmlouvy: string
  klientJmeno: string
  url: string
}) {
  const { orgNazev, primaryColor: primaryColorRaw, zmocnenecJmeno, zadatelJmeno, cisloSmlouvy, klientJmeno, url } = params
  const primaryColor = safeColor(primaryColorRaw)
  return orgEmailLayout(orgNazev, primaryColor, `
    <h2 style="margin:0 0 8px;color:#1a1a2e;font-size:21px;">Smlouva čeká na váš podpis</h2>
    <p style="color:#6b7280;margin:0 0 24px;">Dobrý den, <strong>${zmocnenecJmeno}</strong>.</p>
    <p style="color:#374151;margin:0 0 8px;"><strong>${zadatelJmeno}</strong> vás žádá o podpis smlouvy
    <strong>č. ${escHtml(cisloSmlouvy)}</strong> pro klienta <strong>${escHtml(klientJmeno)}</strong>.</p>
    <p style="color:#374151;margin:0 0 24px;">Po vašem podpisu se smlouva automaticky odešle klientovi
    k elektronickému podpisu.</p>
    <div style="text-align:center;margin:32px 0;">
      <a href="${url}" style="display:inline-block;background:${primaryColor};color:#fff;font-weight:700;font-size:15px;padding:14px 32px;border-radius:10px;text-decoration:none;">
        Zobrazit a podepsat v CRM
      </a>
    </div>
    <p style="color:#9aa3b2;font-size:13px;margin:0;">Podepsat můžete i z telefonu — stačí se přihlásit do CRM.</p>
  `)
}

export function emailCenovaNabidka(params: {
  orgNazev: string
  primaryColor: string
  klientJmeno: string
  kod: string | null
  zprava: string | null
  url: string | null
  platnostDni: number
}) {
  const { orgNazev, primaryColor: primaryColorRaw, klientJmeno, kod, zprava, url, platnostDni } = params
  const primaryColor = safeColor(primaryColorRaw)
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const zpravaHtml = zprava
    ? `<div style="background:#f9fafb;border-left:3px solid ${primaryColor};border-radius:6px;padding:12px 16px;margin:0 0 24px;color:#374151;white-space:pre-wrap;">${esc(zprava)}</div>`
    : ''
  return orgEmailLayout(orgNazev, primaryColor, `
    <h2 style="margin:0 0 8px;color:#1a1a2e;font-size:21px;">Cenová nabídka${kod ? ` ${escHtml(kod)}` : ''}</h2>
    <p style="color:#6b7280;margin:0 0 24px;">Dobrý den, <strong>${escHtml(klientJmeno)}</strong>.</p>
    <p style="color:#374151;margin:0 0 ${zprava ? '12' : '24'}px;">Společnost <strong>${escHtml(orgNazev)}</strong> vám zasílá
    cenovou nabídku${kod ? ` <strong>${escHtml(kod)}</strong>` : ''}. Najdete ji v příloze tohoto e-mailu.</p>
    ${zpravaHtml}
    ${url ? `
    <div style="text-align:center;margin:32px 0;">
      <a href="${url}" style="display:inline-block;background:${primaryColor};color:#fff;font-weight:700;font-size:15px;padding:14px 32px;border-radius:10px;text-decoration:none;">
        Zobrazit nabídku online
      </a>
    </div>
    <p style="color:#9aa3b2;font-size:13px;margin:0;">Odkaz je platný <strong>${platnostDni} dní</strong>.
    S nabídkou vám rádi poradíme — stačí odpovědět na tento e-mail.</p>
    ` : `
    <p style="color:#9aa3b2;font-size:13px;margin:0;">S nabídkou vám rádi poradíme — stačí odpovědět na tento e-mail.</p>
    `}
  `)
}

export function emailPasswordChanged(jmeno: string) {
  return emailLayout(`
    <h2 style="margin:0 0 8px;color:#1A2744;font-size:22px;">Heslo bylo změněno</h2>
    <p style="color:#374151;margin:0 0 24px;">Dobrý den, <strong>${escHtml(jmeno)}</strong>.</p>
    <p style="color:#374151;margin:0 0 24px;">Heslo k vašemu účtu bylo úspěšně změněno.</p>
    <p style="color:#9aa3b2;font-size:13px;">Pokud jste tuto změnu neprovedli, kontaktujte neprodleně administrátora systému.</p>
  `)
}

/** Objednávka materiálu dodavateli — PDF v příloze, text volitelně upravený uživatelem */
export function emailObjednavkaDodavateli(params: {
  orgNazev: string
  primaryColor: string
  cislo: string
  dodavatelNazev: string
  kontaktOsoba: string | null
  zprava: string | null
  pozadovanyTermin: string | null
  odpovedEmail: string | null
}) {
  const { orgNazev, primaryColor: primaryColorRaw, cislo, dodavatelNazev, kontaktOsoba, zprava, pozadovanyTermin, odpovedEmail } = params
  const primaryColor = safeColor(primaryColorRaw)
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const zpravaHtml = zprava
    ? `<div style="background:#f9fafb;border-left:3px solid ${primaryColor};border-radius:6px;padding:12px 16px;margin:0 0 24px;color:#374151;white-space:pre-wrap;">${esc(zprava)}</div>`
    : ''
  return orgEmailLayout(orgNazev, primaryColor, `
    <h2 style="margin:0 0 8px;color:#1a1a2e;font-size:21px;">Objednávka ${esc(cislo)}</h2>
    <p style="color:#6b7280;margin:0 0 24px;">Dobrý den${kontaktOsoba ? `, <strong>${esc(kontaktOsoba)}</strong>` : ''}.</p>
    <p style="color:#374151;margin:0 0 ${zprava ? '12' : '24'}px;">Společnost <strong>${esc(orgNazev)}</strong> vám zasílá objednávku
    materiálu <strong>${esc(cislo)}</strong> (${esc(dodavatelNazev)}). Položky najdete v přiloženém PDF.</p>
    ${zpravaHtml}
    ${pozadovanyTermin ? `<p style="color:#374151;margin:0 0 24px;">Požadovaný termín dodání: <strong>${esc(pozadovanyTermin)}</strong>.</p>` : ''}
    <p style="color:#374151;margin:0 0 8px;">Prosíme o potvrzení objednávky a termínu${odpovedEmail ? ` na <a href="mailto:${esc(odpovedEmail)}" style="color:${primaryColor};">${esc(odpovedEmail)}</a>` : ''}.
    Na dodacím listu uveďte číslo objednávky.</p>
  `)
}

export function emailServisniProtokolKlientovi(params: {
  orgNazev: string
  primaryColor: string
  cislo: string
  datumZasahu: string | null
  zarizeni: string | null
  zprava: string | null
  odpovedEmail: string | null
}) {
  const { orgNazev, primaryColor: primaryColorRaw, cislo, datumZasahu, zarizeni, zprava, odpovedEmail } = params
  const primaryColor = safeColor(primaryColorRaw)
  const zpravaHtml = zprava
    ? `<div style="background:#f9fafb;border-left:3px solid ${primaryColor};border-radius:6px;padding:12px 16px;margin:0 0 24px;color:#374151;white-space:pre-wrap;">${escHtml(zprava)}</div>`
    : ''
  const kontext = [datumZasahu && `ze dne <strong>${escHtml(datumZasahu)}</strong>`, zarizeni && `(${escHtml(zarizeni)})`]
    .filter(Boolean).join(' ')
  return orgEmailLayout(orgNazev, primaryColor, `
    <h2 style="margin:0 0 8px;color:#1a1a2e;font-size:21px;">Servisní protokol ${escHtml(cislo)}</h2>
    <p style="color:#6b7280;margin:0 0 24px;">Dobrý den,</p>
    <p style="color:#374151;margin:0 0 ${zprava ? '12' : '24'}px;">v příloze vám zasíláme servisní protokol k provedenému zásahu${kontext ? ` ${kontext}` : ''}.
    Najdete v něm popis provedených prací, zjištěné závady a naše doporučení.</p>
    ${zpravaHtml}
    <p style="color:#374151;margin:0 0 8px;">V případě dotazů nám odpovězte${odpovedEmail ? ` na <a href="mailto:${escHtml(odpovedEmail)}" style="color:${primaryColor};">${escHtml(odpovedEmail)}</a>` : ' na tento e-mail'}.</p>
    <p style="color:#374151;margin:16px 0 0;">S pozdravem<br/><strong>${escHtml(orgNazev)}</strong></p>
  `)
}
