import 'dotenv/config'
import PgBoss from 'pg-boss'
import { prisma } from '../lib/prisma'
import { findDueReminders, processReminder } from './reminders'
import { sweepWebhookOutbox, deliverWebhook } from './webhooks'
import { sweepExpirovanePodpisy, sweepPripominkyPodpisu } from './podpisy'
import { sweepVykazPripominky } from '../lib/vykazPripominka'
import { sweepNabidkyFollowUp } from './followupy'
import { sweepKpiTydenniSouhrn } from './kpiSouhrn'
import { sweepRevizeNaradi } from './naradiRevize'
import { sweepTerminyVozidel } from '../lib/vozovyPark'
import { abraKonfigurace } from '../lib/abra/flexi'
import { synchronizujAbra } from '../lib/abra/sync'
import { QUEUE_WEBHOOK_SWEEP, QUEUE_WEBHOOK_DELIVER, type WebhookJob } from '../lib/webhooks'

/**
 * Background worker (PM2 proces nanto-crm-worker, samostatný od Next.js).
 * pg-boss běží nad stejnou PostgreSQL ve vlastním schématu `pgboss`.
 *
 * Fronty:
 *  - reminders-sweep   cron každou minutu, zařadí zralé připomínky
 *  - activity-reminder zpracování jedné připomínky (bell + email)
 *  - webhooks-sweep    cron každou minutu, vymete webhook_outbox
 *  - webhook-deliver   doručení jedné události na jeden endpoint
 *  - kpi-tydenni-souhrn  pondělí 7:00 Europe/Prague, souhrn KPI vedení jednatelům
 *  - naradi-revize   7:15 Europe/Prague, revize nářadí za 14 dní / dnes (výbava technika)
 *  - vozidla-terminy 7:20 Europe/Prague, STK/pojištění/známka/servis za 30 a 14 dní / dnes (vozový park)
 *  - abra-sync         každých 30 min 6–20 h, vydané faktury z ABRA Flexi (jen čtení), když je v .env
 */

const QUEUE_SWEEP = 'reminders-sweep'
const QUEUE_REMINDER = 'activity-reminder'

async function main() {
  const boss = new PgBoss({
    connectionString: process.env.DATABASE_URL!,
    schema: 'pgboss',
    max: 5,
  })
  boss.on('error', (err) => console.error('[pg-boss]', err))
  await boss.start()

  await boss.createQueue(QUEUE_SWEEP)
  await boss.createQueue(QUEUE_REMINDER)
  await boss.schedule(QUEUE_SWEEP, '* * * * *')

  await boss.work(QUEUE_SWEEP, async () => {
    const due = await findDueReminders(prisma)
    for (const a of due) {
      // singletonKey: tatáž aktivita se nezařadí dvakrát, dokud job čeká
      await boss.send(QUEUE_REMINDER, { activityId: a.id }, { singletonKey: a.id, retryLimit: 3, retryDelay: 60 })
    }
    if (due.length > 0) console.log(`[sweep] zařazeno ${due.length} připomínek`)
  })

  await boss.work<{ activityId: string }>(QUEUE_REMINDER, async ([job]) => {
    const result = await processReminder(prisma, job.data.activityId)
    console.log(`[reminder] aktivita ${job.data.activityId}: ${result}`)
  })

  await boss.createQueue(QUEUE_WEBHOOK_SWEEP)
  await boss.createQueue(QUEUE_WEBHOOK_DELIVER)
  await boss.schedule(QUEUE_WEBHOOK_SWEEP, '* * * * *')

  await boss.work(QUEUE_WEBHOOK_SWEEP, async () => {
    const n = await sweepWebhookOutbox(prisma, (job, opts) =>
      boss.send(QUEUE_WEBHOOK_DELIVER, job, {
        ...opts,
        retryLimit: 5,
        retryDelay: 60,
        retryBackoff: true,
        expireInSeconds: 30,
      })
    )
    if (n > 0) console.log(`[webhooks] zařazeno ${n} doručení`)
  })

  await boss.work<WebhookJob>(QUEUE_WEBHOOK_DELIVER, async ([job]) => {
    const result = await deliverWebhook(prisma, job.data)
    console.log(`[webhook] ${job.data.event} → endpoint ${job.data.endpointId}: ${result}`)
  })

  const QUEUE_PODPISY_SWEEP = 'podpisy-sweep'
  await boss.createQueue(QUEUE_PODPISY_SWEEP)
  await boss.schedule(QUEUE_PODPISY_SWEEP, '15 * * * *') // 1× za hodinu stačí, odkazy platí 30 dní

  await boss.work(QUEUE_PODPISY_SWEEP, async () => {
    const n = await sweepExpirovanePodpisy(prisma)
    if (n > 0) console.log(`[podpisy] expirováno ${n} podpisových odkazů`)
    const p = await sweepPripominkyPodpisu(prisma)
    if (p > 0) console.log(`[podpisy] odesláno ${p} připomínek klientům`)
  })

  const QUEUE_FOLLOWUP_SWEEP = 'followupy-sweep'
  await boss.createQueue(QUEUE_FOLLOWUP_SWEEP)
  await boss.schedule(QUEUE_FOLLOWUP_SWEEP, '30 7 * * *') // 1× denně ráno — follow-up má přijít v pracovní době

  await boss.work(QUEUE_FOLLOWUP_SWEEP, async () => {
    const n = await sweepNabidkyFollowUp(prisma)
    if (n > 0) console.log(`[followupy] odesláno ${n} follow-up připomínek k nabídkám`)
  })

  const QUEUE_KPI_SOUHRN = 'kpi-tydenni-souhrn'
  await boss.createQueue(QUEUE_KPI_SOUHRN)
  // Ostatní crony jedou v UTC; tady záleží na „pondělí 7:00“ místního času (R18)
  await boss.schedule(QUEUE_KPI_SOUHRN, '0 7 * * 1', {}, { tz: 'Europe/Prague' })

  await boss.work(QUEUE_KPI_SOUHRN, async () => {
    const n = await sweepKpiTydenniSouhrn(prisma)
    if (n > 0) console.log(`[kpi-souhrn] odesláno ${n} týdenních souhrnů KPI`)
  })

  const QUEUE_VYKAZ_PRIPOMINKA = 'vykaz-pripominka'
  await boss.createQueue(QUEUE_VYKAZ_PRIPOMINKA)
  // 18:00 místního času po–so: technik byl dnes na zakázce a nic nezapsal → push
  await boss.schedule(QUEUE_VYKAZ_PRIPOMINKA, '0 18 * * 1-6', {}, { tz: 'Europe/Prague' })

  await boss.work(QUEUE_VYKAZ_PRIPOMINKA, async () => {
    const n = await sweepVykazPripominky()
    if (n > 0) console.log(`[vykaz-pripominka] odesláno ${n} připomínek zápisu práce`)
  })

  const QUEUE_NARADI_REVIZE = 'naradi-revize'
  await boss.createQueue(QUEUE_NARADI_REVIZE)
  await boss.schedule(QUEUE_NARADI_REVIZE, '15 7 * * *', {}, { tz: 'Europe/Prague' })

  await boss.work(QUEUE_NARADI_REVIZE, async () => {
    const n = await sweepRevizeNaradi(prisma)
    if (n > 0) console.log(`[naradi-revize] upozornění na ${n} revizí nářadí`)
  })

  const QUEUE_VOZIDLA_TERMINY = 'vozidla-terminy'
  await boss.createQueue(QUEUE_VOZIDLA_TERMINY)
  await boss.schedule(QUEUE_VOZIDLA_TERMINY, '20 7 * * *', {}, { tz: 'Europe/Prague' })

  await boss.work(QUEUE_VOZIDLA_TERMINY, async () => {
    const n = await sweepTerminyVozidel(prisma)
    if (n > 0) console.log(`[vozidla-terminy] upozornění na ${n} termínů aut`)
  })

  const QUEUE_ABRA_SYNC = 'abra-sync'
  const abra = abraKonfigurace()
  await boss.createQueue(QUEUE_ABRA_SYNC)
  if (abra) {
    // Data jsou malá (~60 kB), v noci se ve Flexi nic neděje
    await boss.schedule(QUEUE_ABRA_SYNC, '*/30 6-20 * * *', {}, { tz: 'Europe/Prague' })
    await boss.work(QUEUE_ABRA_SYNC, async () => {
      const r = await synchronizujAbra(prisma, abra)
      console.log(`[abra] faktur ${r.celkem}, se zakázkou ${r.sparovano}, smazáno ${r.smazano}`)
    })
  } else {
    await boss.unschedule(QUEUE_ABRA_SYNC)
  }

  console.log('[worker] běží — fronty:', QUEUE_SWEEP, QUEUE_REMINDER, QUEUE_WEBHOOK_SWEEP, QUEUE_WEBHOOK_DELIVER, QUEUE_PODPISY_SWEEP, QUEUE_FOLLOWUP_SWEEP, QUEUE_KPI_SOUHRN, abra ? QUEUE_ABRA_SYNC : '(abra-sync vypnuto)')

  const shutdown = async (signal: string) => {
    console.log(`[worker] ${signal}, ukončuji…`)
    await boss.stop({ wait: true, timeout: 10_000 })
    await prisma.$disconnect()
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown('SIGINT'))
  process.on('SIGTERM', () => void shutdown('SIGTERM'))
}

main().catch((err) => {
  console.error('[worker] start selhal:', err)
  process.exit(1)
})
