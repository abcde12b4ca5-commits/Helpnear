// Fair-use rules, applied on a schedule by the edge worker with the service account (it bypasses the security rules).
// Everything here is idempotent: strikes and notifications use fixed document ids, claim changes use update-time preconditions,
// so overlapping runs or a client acting at the same moment cannot double-apply or overwrite a newer change.
// All numbers come from config/app (Admin > Settings). Nothing here runs unless autoRulesEnabled is true.
import { docsUrl, fsBool, fsFetch, fsNum, fsString, fsTime, parseServiceAccount, type Env, type FsFields } from './google'
import { pushToUser } from './push'

interface PolicyConfig {
  autoRulesEnabled: boolean
  penaltyWindowDays: number
  clientFreezeAt: number
  clientReviewAt: number
  workerFreezeAt: number
  workerReviewAt: number
  freezeDays: number
  noResponseHours: number
  noResponseStrikes: boolean
  autoConfirmDays: number
  noShowFreezeAt: number
  noShowFreezeDays: number
  noShowWindowDays: number
  referralEnabled: boolean
  referralFreeJobs: number
  referralMaxPerUser: number
}

const DAY = 86_400_000
const HOUR = 3_600_000
const COUNTED = ['late_cancel', 'no_response', 'dispute'] // 'warning' and 'conduct' belong to the admin's own ladder; 'no_show' has its own limit (noShowFreezeAt)

interface PolicyResult { disabled?: boolean; reminders?: number; ratingReminders?: number; autoConfirmed: number; released: number; strikes: number; frozen: number; flagged: number; noShows: number; referralsRewarded: number; photosCleared?: number; stoppedEarly: boolean }

interface Doc { name: string; updateTime?: string; fields?: FsFields }
class BudgetExceeded extends Error {}

const ts = (ms: number) => ({ timestampValue: new Date(ms).toISOString() })
const str = (v: string) => ({ stringValue: v })
const int = (n: number) => ({ integerValue: String(n) })
const claimIds = (name: string) => /requests\/([^/]+)\/claims\/([^/]+)$/.exec(name)?.slice(1) as [string, string] | undefined
const eq = (field: string, value: string) => ({ fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: str(value) } })
const cmp = (field: string, op: 'LESS_THAN_OR_EQUAL' | 'GREATER_THAN_OR_EQUAL', ms: number) => ({ fieldFilter: { field: { fieldPath: field }, op, value: ts(ms) } })

export async function runPolicy(env: Env, now = Date.now()): Promise<PolicyResult> {
  const sa = parseServiceAccount(env)
  const base = docsUrl(env.FIREBASE_PROJECT_ID)
  const limit = Math.max(5, Number.parseInt(env.CRON_SUBREQUEST_LIMIT ?? '40', 10) || 40)
  const maxItems = Math.min(20, Math.max(1, Number.parseInt(env.CRON_MAX_ITEMS ?? '5', 10) || 5))
  let used = 0
  const call = async (url: string, init: RequestInit = {}): Promise<Response> => {
    if (used >= limit) throw new BudgetExceeded()
    used++
    return fsFetch(sa, url, init)
  }
  const result: PolicyResult = { autoConfirmed: 0, released: 0, strikes: 0, frozen: 0, flagged: 0, noShows: 0, referralsRewarded: 0, stoppedEarly: false }

  const getDoc = async (path: string): Promise<Doc | null> => {
    const res = await call(`${base}/${path}`)
    return res.ok ? ((await res.json()) as Doc) : null
  }
  const query = async (structuredQuery: Record<string, unknown>): Promise<Doc[]> => {
    const res = await call(`${base}:runQuery`, { method: 'POST', body: JSON.stringify({ structuredQuery }) })
    if (!res.ok) throw new Error(`runQuery ${res.status}`)
    return ((await res.json()) as { document?: Doc }[]).flatMap((r) => (r.document ? [r.document] : []))
  }
  const claims = (filters: unknown[], orderField: string, n: number) => query({
    from: [{ collectionId: 'claims', allDescendants: true }],
    where: { compositeFilter: { op: 'AND', filters } },
    orderBy: [{ field: { fieldPath: orderField }, direction: 'ASCENDING' }],
    limit: n,
  })
  /** Creates a document with a fixed id. Returns false when it already exists (409), so repeats do nothing. */
  const create = async (collectionPath: string, id: string, fields: FsFields): Promise<boolean> => {
    const res = await call(`${base}/${collectionPath}?documentId=${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ fields }) })
    return res.ok
  }
  // Pushes cost subrequests too (1 to list the devices + up to 2 sends), so they are counted in the same budget. A skipped push is fine:
  // the in-app notification is already stored.
  const pushOne = async (toId: string, title: string, body: string, path: string): Promise<void> => {
    if (used + 3 > limit) return
    used += 3
    try { await pushToUser(sa, env, toId, title.slice(0, 80), body.slice(0, 140), `${env.SITE_URL}${path}`, 2) } catch { /* the stored notification is enough */ }
  }
  /** Stores the in-app notification (fixed id, so a repeat does nothing) and, only the first time, pushes the person's phone. */
  const notify = async (toId: string, requestId: string, kind: string, message: string, push?: { title: string; path: string }): Promise<boolean> => {
    const made = await create(`notifications/${toId}/items`, `${requestId}_${toId}_${kind}`, {
      type: str('system'), requestId: str(requestId), fromId: str('system'), message: str(message.slice(0, 140)), read: { booleanValue: false }, createdAt: ts(now),
    } as FsFields)
    if (made && push) await pushOne(toId, push.title, message, push.path)
    return made
  }
  const patch = async (name: string, fields: FsFields, updateTime?: string): Promise<boolean> => {
    const mask = Object.keys(fields).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&')
    const pre = updateTime ? `&currentDocument.updateTime=${encodeURIComponent(updateTime)}` : ''
    const res = await call(`https://firestore.googleapis.com/v1/${name}?${mask}${pre}`, { method: 'PATCH', body: JSON.stringify({ fields }) })
    return res.ok
  }

  try {
    const cfgDoc = await getDoc('config/app')
    const f = cfgDoc?.fields
    const cfg: PolicyConfig = {
      autoRulesEnabled: f?.autoRulesEnabled ? fsBool(f, 'autoRulesEnabled') : true,
      penaltyWindowDays: fsNum(f, 'penaltyWindowDays', 30), clientFreezeAt: fsNum(f, 'clientFreezeAt', 3), clientReviewAt: fsNum(f, 'clientReviewAt', 5),
      workerFreezeAt: fsNum(f, 'workerFreezeAt', 2), workerReviewAt: fsNum(f, 'workerReviewAt', 4), freezeDays: fsNum(f, 'freezeDays', 7),
      noResponseHours: fsNum(f, 'noResponseHours', 48), noResponseStrikes: f?.noResponseStrikes ? fsBool(f, 'noResponseStrikes') : true,
      autoConfirmDays: fsNum(f, 'autoConfirmDays', 7),
      noShowFreezeAt: fsNum(f, 'noShowFreezeAt', 2), noShowFreezeDays: fsNum(f, 'noShowFreezeDays', 30), noShowWindowDays: fsNum(f, 'noShowWindowDays', 180),
      referralEnabled: f?.referralEnabled ? fsBool(f, 'referralEnabled') : false, referralFreeJobs: fsNum(f, 'referralFreeJobs', 3), referralMaxPerUser: fsNum(f, 'referralMaxPerUser', 10),
    }
    if (!cfg.autoRulesEnabled) return { ...result, disabled: true }
    const touched = new Map<string, 'client' | 'worker'>()
    const noShowUsers = new Set<string>()

    // 0) Reminders: about 24 hours and 2 hours before a job the client agreed to, both people get a stored notification and a phone push.
    //    Each run looks only at the jobs that crossed the line in the last ~25 minutes (the schedule is every 15), so it costs one small query
    //    per reminder kind. Fixed notification ids make the overlap between runs harmless (a repeat creates nothing and pushes nothing).
    for (const [kind, ahead, when] of [['remind24', 24 * HOUR, 'in about 24 hours'], ['remind2', 2 * HOUR, 'in about 2 hours']] as const) {
      const due = await claims([
        cmp('scheduledAt', 'LESS_THAN_OR_EQUAL', now + ahead), cmp('scheduledAt', 'GREATER_THAN_OR_EQUAL', now + ahead - 25 * 60_000),
        eq('status', 'accepted'),
        { fieldFilter: { field: { fieldPath: 'clientAgreed' }, op: 'EQUAL', value: { booleanValue: true } } },
      ], 'scheduledAt', maxItems)
      for (const d of due) {
        if (used > 30) break // keep room for the fair-use rules below
        const ids = claimIds(d.name)
        const clientId = fsString(d.fields, 'clientId')
        if (!ids || !clientId) continue
        const message = `Reminder: "${fsString(d.fields, 'title').slice(0, 70)}" is scheduled ${when}.`
        if (await notify(ids[1], ids[0], kind, message, { title: 'Service reminder', path: '/dashboard' })) result.reminders = (result.reminders ?? 0) + 1
        if (await notify(clientId, ids[0], kind, message, { title: 'Service reminder', path: '/my-requests' })) result.reminders = (result.reminders ?? 0) + 1
      }
    }

    // 0b) Rating reminder: a client whose job was confirmed about 24 hours ago and who has not rated the worker yet gets one reminder (stored notification + phone push).
    //     Like the reminders above, each run looks only at the jobs that crossed the 24-hour line in the last ~25 minutes, and the fixed notification id makes a repeat harmless.
    for (const d of await claims([eq('status', 'confirmed'), cmp('confirmedAt', 'LESS_THAN_OR_EQUAL', now - 24 * HOUR), cmp('confirmedAt', 'GREATER_THAN_OR_EQUAL', now - 24 * HOUR - 25 * 60_000)], 'confirmedAt', maxItems)) {
      if (used > 26) break // keep room for the fair-use rules below
      const ids = claimIds(d.name)
      const clientId = fsString(d.fields, 'clientId')
      if (!ids || !clientId) continue
      if (await getDoc(`reviews/${ids[0]}_${ids[1]}`)) continue // already rated
      const who = fsString(d.fields, 'workerName').slice(0, 40) || 'your worker'
      const message = `How did ${who} do? Rate "${fsString(d.fields, 'title').slice(0, 60)}" in My requests: it takes 10 seconds and helps other clients.`
      if (await notify(clientId, ids[0], 'ratereminder', message, { title: 'Rate your worker', path: '/my-requests' })) result.ratingReminders = (result.ratingReminders ?? 0) + 1
    }

    // 1) A job marked done and ignored by the client is confirmed automatically (protects the worker).
    for (const d of await claims([eq('status', 'done'), cmp('doneAt', 'LESS_THAN_OR_EQUAL', now - cfg.autoConfirmDays * DAY)], 'doneAt', maxItems)) {
      const ids = claimIds(d.name)
      if (!ids) continue
      const ok = await patch(d.name, { status: str('confirmed'), confirmedAt: ts(now), autoConfirmed: { booleanValue: true } }, d.updateTime)
      if (!ok) continue // the client confirmed or reopened in the meantime
      result.autoConfirmed++
      await notify(ids[1], ids[0], 'autoconfirm', `Confirmed automatically after ${cfg.autoConfirmDays} days without an answer from the client: ${fsString(d.fields, 'title')}`, { title: 'Your service was confirmed', path: '/dashboard' })
    }

    // 2) A worker who accepted but never got a price agreed within the time limit is released (slot freed, optional strike).
    const stale = await claims([eq('status', 'accepted'), cmp('createdAt', 'LESS_THAN_OR_EQUAL', now - cfg.noResponseHours * HOUR)], 'createdAt', maxItems * 2)
    let handled = 0
    for (const d of stale) {
      if (handled >= maxItems) break
      const ids = claimIds(d.name)
      if (!ids || fsBool(d.fields, 'clientAgreed')) continue
      handled++
      const [requestId, workerId] = ids
      const req = await getDoc(`requests/${requestId}`)
      if (!req?.fields) continue
      const status = fsString(req.fields, 'status')
      const reason = `No agreed price within ${cfg.noResponseHours} hours`
      // A job that was counted for the plans is taken back out of both people's counters in the same atomic commit (never below zero).
      const billWrites: unknown[] = []
      if (fsBool(d.fields, 'billCounted')) {
        const key = `x:${requestId}:${workerId}`
        for (const [uid, side] of [[workerId, 'worker'], [fsString(d.fields, 'clientId'), 'client']] as const) {
          const b = await getDoc(`billing/${uid}`)
          if (!b?.fields) continue
          const [nF, kF] = side === 'worker' ? ['wCount', 'wKey'] : ['cCount', 'cKey']
          const n = fsNum(b.fields, nF)
          billWrites.push({ update: { name: b.name, fields: { [nF]: int(n > 0 ? n - 1 : 0), [kF]: str(key) } },
            updateMask: { fieldPaths: [nF, kF] }, currentDocument: { updateTime: b.updateTime } })
        }
      }
      const res = await call(`${base}:commit`, {
        method: 'POST',
        body: JSON.stringify({ writes: [
          { update: { name: d.name, fields: { status: str('cancelled'), cancelledBy: str('system'), cancelReason: str(reason), cancelledAt: ts(now), cancelWasLate: { booleanValue: false } } },
            updateMask: { fieldPaths: ['status', 'cancelledBy', 'cancelReason', 'cancelledAt', 'cancelWasLate'] }, currentDocument: { updateTime: d.updateTime } },
          { update: { name: req.name, fields: { claimsCount: int(Math.max(0, fsNum(req.fields, 'claimsCount') - 1)), status: str(status === 'filled' ? 'open' : status), lastWorkerId: str(workerId) } },
            updateMask: { fieldPaths: ['claimsCount', 'status', 'lastWorkerId'] }, currentDocument: { updateTime: req.updateTime } },
          ...billWrites,
        ] }),
      })
      if (!res.ok) continue // someone changed the claim or request meanwhile: try again next run
      result.released++
      const title = fsString(d.fields, 'title')
      await notify(workerId, requestId, 'released', `You were released from "${title}": ${reason}.`, { title: 'You were released from a service', path: '/dashboard' })
      await notify(fsString(d.fields, 'clientId'), requestId, 'released', `A worker was released from "${title}": ${reason}. Another worker can accept now.`, { title: 'A worker was released from your request', path: '/my-requests' })
      if (cfg.noResponseStrikes && await create('strikes', `${requestId}_${workerId}_noresp`, {
        userId: str(workerId), role: str('worker'), type: str('no_response'), requestId: str(requestId), note: str(reason), createdAt: ts(now), by: str('system'),
      })) { result.strikes++; touched.set(workerId, 'worker') }
    }

    // 3) Late cancellations (cancelled after the client agreed) become strikes. Only cancellations since the last run are read.
    const meta = await getDoc('meta/cron')
    const since = fsTime(meta?.fields, 'lastCancelScan') || now - 2 * DAY
    let lastTs = 0
    for (const d of await claims([eq('status', 'cancelled'), cmp('cancelledAt', 'GREATER_THAN_OR_EQUAL', since)], 'cancelledAt', maxItems * 3)) {
      const ids = claimIds(d.name)
      const by = fsString(d.fields, 'cancelledBy')
      const at = fsTime(d.fields, 'cancelledAt')
      if (ids && fsBool(d.fields, 'cancelWasLate') && (by === 'worker' || by === 'client')) {
        const userId = by === 'worker' ? ids[1] : fsString(d.fields, 'clientId')
        if (userId && await create('strikes', `${ids[0]}_${ids[1]}_late`, {
          userId: str(userId), role: str(by), type: str('late_cancel'), requestId: str(ids[0]), note: str('Cancelled after the price was agreed'), createdAt: ts(now), by: str('system'),
        })) { result.strikes++; touched.set(userId, by) }
      }
      // The client reported that the agreed worker did not come: a no-show strike (the rules only allow it after the appointment + waiting time).
      if (ids && fsBool(d.fields, 'noShow') && by === 'client') {
        if (await create('strikes', `${ids[0]}_${ids[1]}_noshow`, {
          userId: str(ids[1]), role: str('worker'), type: str('no_show'), requestId: str(ids[0]), note: str('Did not show up at the appointment'), createdAt: ts(now), by: str('system'),
        })) { result.strikes++; result.noShows++; touched.set(ids[1], 'worker'); noShowUsers.add(ids[1]) }
      }
      lastTs = Math.max(lastTs, at)
    }
    if (lastTs > 0) await patch(`projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/meta/cron`, { lastCancelScan: ts(lastTs + 1) })

    // 4) Users who got a new strike: freeze or flag for review when they reach the limits (set in Admin > Settings).
    //    No-shows have their own limit: noShowFreezeAt of them inside noShowWindowDays freezes the worker for noShowFreezeDays.
    let evaluated = 0
    for (const [userId, role] of touched) {
      if (evaluated++ >= maxItems) break
      const strikes = await query({ from: [{ collectionId: 'strikes' }], where: eq('userId', userId), limit: 100 })
      const count = strikes.filter((s) => COUNTED.includes(fsString(s.fields, 'type')) && fsTime(s.fields, 'createdAt') >= now - cfg.penaltyWindowDays * DAY).length
      const noShows = strikes.filter((s) => fsString(s.fields, 'type') === 'no_show' && fsTime(s.fields, 'createdAt') >= now - cfg.noShowWindowDays * DAY).length
      const freezeAt = role === 'client' ? cfg.clientFreezeAt : cfg.workerFreezeAt
      const reviewAt = role === 'client' ? cfg.clientReviewAt : cfg.workerReviewAt
      const byNoShow = noShowUsers.has(userId) && noShows >= cfg.noShowFreezeAt
      if (count < freezeAt && !byNoShow) continue
      const user = await getDoc(`users/${userId}`)
      if (!user?.fields) continue
      const days = byNoShow ? cfg.noShowFreezeDays : cfg.freezeDays
      const reason = byNoShow ? `${noShows} no-shows in ${cfg.noShowWindowDays} days (did not come to the appointment)` : `${count} strikes in ${cfg.penaltyWindowDays} days (late cancellations or no response)`
      const fields: FsFields = {}
      const target = now + days * DAY
      const frozenUntil = fsTime(user.fields, 'frozenUntil')
      if (byNoShow ? frozenUntil < target - DAY : frozenUntil <= now) {
        Object.assign(fields, { frozenUntil: ts(target), frozenReason: str(reason) })
        result.frozen++
      }
      if (count >= reviewAt && !fsBool(user.fields, 'needsReview')) {
        Object.assign(fields, { needsReview: { booleanValue: true }, reviewReason: str(reason) })
        result.flagged++
      }
      if (Object.keys(fields).length === 0) continue
      await patch(user.name, fields)
      if (fields.frozenUntil) await notify(userId, 'account', `freeze_${Math.floor(now / DAY)}`, `Your account is limited for ${days} days: ${reason}.`, { title: 'Your account is limited', path: '/notifications' })
    }

    // 5) Invite reward: when an invited CLIENT gets a first job confirmed, the inviter receives free jobs (the number is set in Admin > Settings).
    //    One atomic commit moves the invitation to "rewarded" (with an update-time check, so it can never be paid twice) and adds the jobs to the
    //    inviter's counter: bought jobs for a client (cBought) or a worker (wBought), the same counter plans use.
    if (cfg.referralEnabled && cfg.referralFreeJobs > 0) {
      for (const r of await query({ from: [{ collectionId: 'referrals' }], where: eq('status', 'pending'), limit: maxItems })) {
        const inviteeId = r.name.split('/').pop() ?? ''
        const inviterId = fsString(r.fields, 'inviterId')
        if (!inviteeId || !inviterId || fsString(r.fields, 'inviteeRole') !== 'client') continue
        const first = await query({
          from: [{ collectionId: 'claims', allDescendants: true }],
          where: { compositeFilter: { op: 'AND', filters: [eq('clientId', inviteeId), eq('status', 'confirmed')] } }, limit: 1,
        })
        if (first.length === 0) continue
        const already = await query({ from: [{ collectionId: 'referrals' }], where: { compositeFilter: { op: 'AND', filters: [eq('inviterId', inviterId), eq('status', 'rewarded')] } }, limit: cfg.referralMaxPerUser })
        if (already.length >= cfg.referralMaxPerUser) { await patch(r.name, { status: str('rejected'), adminId: str('system') }, r.updateTime); continue }
        const inviter = await getDoc(`users/${inviterId}`)
        if (!inviter?.fields) continue
        const field = fsString(inviter.fields, 'role') === 'worker' ? 'wBought' : 'cBought'
        const bill = await getDoc(`billing/${inviterId}`)
        const billName = `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/billing/${inviterId}`
        const billWrite = bill?.fields
          ? { update: { name: bill.name, fields: { [field]: int(fsNum(bill.fields, field) + cfg.referralFreeJobs) } }, updateMask: { fieldPaths: [field] }, currentDocument: { updateTime: bill.updateTime } }
          : { update: { name: billName, fields: { wCount: int(0), wBought: int(field === 'wBought' ? cfg.referralFreeJobs : 0), wKey: str(''), cCount: int(0), cBought: int(field === 'cBought' ? cfg.referralFreeJobs : 0), cKey: str('') } }, currentDocument: { exists: false } }
        const res = await call(`${base}:commit`, {
          method: 'POST',
          body: JSON.stringify({ writes: [
            { update: { name: r.name, fields: { status: str('rewarded'), adminId: str('system'), rewardedAt: ts(now), freeJobs: int(cfg.referralFreeJobs) } },
              updateMask: { fieldPaths: ['status', 'adminId', 'rewardedAt', 'freeJobs'] }, currentDocument: { updateTime: r.updateTime } },
            billWrite,
          ] }),
        })
        if (!res.ok) continue // an admin or another run changed it meanwhile: try again next run
        result.referralsRewarded++
        await notify(inviterId, `referral-${inviteeId.slice(0, 12)}`, 'refreward', `Your invited friend's first service was confirmed. ${cfg.referralFreeJobs} free service${cfg.referralFreeJobs === 1 ? '' : 's'} added to your account.`, { title: 'Free services added', path: '/notifications' })
      }
    }

    // 6) Job pictures are stored inside Firestore (small text) and the free plan has 1 GB in total, so a request's pictures are deleted a week
    //    after its date has passed. Each run looks only at the requests that crossed that line in the last ~25 minutes (the schedule is every 15),
    //    so it costs almost nothing. Best effort: a failure here never stops the rules above.
    try {
      const KEEP = 7 * DAY
      const old = await query({
        from: [{ collectionId: 'requests' }],
        where: { compositeFilter: { op: 'AND', filters: [cmp('expiresAt', 'LESS_THAN_OR_EQUAL', now - KEEP), cmp('expiresAt', 'GREATER_THAN_OR_EQUAL', now - KEEP - 25 * 60_000)] } },
        orderBy: [{ field: { fieldPath: 'expiresAt' }, direction: 'ASCENDING' }],
        limit: maxItems * 2,
      })
      for (const d of old) {
        const id = d.name.split('/').pop()
        if (!id) continue
        const res = await call(`${base}/requests/${id}/private/photos`, { method: 'DELETE' })
        if (res.ok) result.photosCleared = (result.photosCleared ?? 0) + 1
      }
    } catch (e) {
      if (e instanceof BudgetExceeded) throw e
    }
  } catch (e) {
    if (!(e instanceof BudgetExceeded)) throw e
    result.stoppedEarly = true // the rest is picked up by the next run
  }
  return result
}
