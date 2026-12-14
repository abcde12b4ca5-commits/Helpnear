import type { Timestamp } from 'firebase/firestore'

export type Role = 'client' | 'worker'
export type Urgency = 'asap' | 'this_week' | 'flexible'

export interface AppConfig {
  /** Invite program. When an invited CLIENT gets a first job confirmed, the inviter automatically receives `referralFreeJobs` free jobs (set in Admin > Settings). */
  referralEnabled: boolean
  referralFreeJobs: number
  referralMaxPerUser: number
  referralBadgeAt: number
  signupOpen: boolean
  maintenanceMode: boolean
  maxWorkersPerRequest: number
  requestExpiryHours: number
  maxCategoriesPerWorker: number
  freeRequestsPerClient: number
  feesEnabled: boolean
  promotionFeeUsd: number | null
  /** Fair-use rules. All editable in Admin > Settings. The scheduled edge worker applies them (see docs/discipline.md). */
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
  disputeAfterReopens: number
  /** Plans (needs feesEnabled). Everyone starts with this many free jobs (once per person); after that they buy a plan. Admin > Settings. */
  freeJobsWorker: number
  freeJobsClient: number
  /** No-show rule: the client presses "worker did not come" once this many hours have passed after the appointment. */
  noShowAfterHours: number
  /** A worker with this many no-shows inside `noShowWindowDays` is frozen for `noShowFreezeDays`. All editable in Admin > Settings. */
  noShowFreezeAt: number
  noShowFreezeDays: number
  noShowWindowDays: number
}

export interface Category {
  id: string
  name: string
  enabled: boolean
  riskLevel: 'low' | 'regulated' | 'high'
  requiresLicenseCheck: boolean
  allowedServices: string[]
  blockedKeywords: string[]
  notes: string
  /** Two-letter state codes where this category is switched off (empty = available in every state). */
  disabledStates: string[]
}

export interface LegalDoc {
  id: string
  title: string
  version: string
  isDraft: boolean
  body: string
}

export interface UserDoc {
  role: Role
  displayName: string
  email: string
  termsVersion: string
  status: 'active' | 'suspended'
  /** Set by an admin or the scheduled worker: cannot post (client) or accept (worker) until this moment. */
  frozenUntil?: Timestamp | null
  frozenReason?: string
  /** Set by the scheduled worker when strikes reach the review threshold. An admin clears it. */
  needsReview?: boolean
  reviewReason?: string
}

export interface WorkerDoc {
  displayName: string
  bio: string
  categories: string[]
  baseZip: string
  city: string
  state: string
  lat: number
  lng: number
  radiusMiles: number
  /** 'radius': requests within radiusMiles of the base point. 'cities': requests posted in the cities listed in `cities` (keys like 'TX|Austin'). Older profiles have neither field: radius. */
  workMode?: 'radius' | 'cities'
  cities?: string[]
  /** Neighborhoods inside those cities, keys like 'TX|Austin|Hyde Park'. A city with none listed here means the whole city. Older profiles: none. */
  areas?: string[]
  /** `${categoryId}|${cell}` for every service x covered cell. Used for feed queries and push matching. */
  matchKeys: string[]
  confirmedCategories: string[]
  licenseNote: string
  insuranceNote: string
  ratingCount: number
  ratingAverage: number
  isListed: boolean
}

export interface RequestDoc {
  id: string
  clientId: string
  categoryId: string
  categoryName: string
  zip: string
  city: string
  state: string
  lat: number
  lng: number
  cell: string
  /** Neighborhood the client picked inside the city. Empty = the whole city / not listed. Older requests do not have it. */
  area?: string
  workersNeeded: number
  /** Requests posted together share a groupId (one position per kind of worker). Older requests have neither field. */
  groupId?: string
  groupSize?: number
  /** Set only when a worker is released from a request (rules use it to tie the counter to the cancelled claim). */
  lastWorkerId?: string
  title: string
  description: string
  urgency: Urgency
  budgetRange: string
  status: 'open' | 'filled' | 'closed' | 'expired' | 'removed'
  /** Workers currently accepted (cancelled workers are subtracted). */
  claimsCount: number
  matchKey: string
  createdAt: Timestamp | null
  expiresAt: Timestamp
  /** The date and time the client wants the work done. Older requests do not have it. */
  scheduledAt?: Timestamp
}

/** Exact place of the work. Stored apart from the request: only the client, an admin and a worker the client agreed to can read it. */
export interface LocationDoc {
  addressDetails: string
  landmark: string
  pinLat: number
  pinLng: number
}

/** Up to two small compressed photos of the job (data URLs). Readable by the client, admins and workers who can see the request. */
export interface PhotosDoc { images: string[] }

export type ClaimStatus = 'accepted' | 'done' | 'confirmed' | 'cancelled' | 'disputed' | 'voided'

export interface ClaimDoc {
  workerId: string
  requestId: string
  clientId: string
  categoryId: string
  categoryName: string
  title: string
  workerName: string
  status: ClaimStatus
  /** Client agreed to the worker's price and scope (reset when the worker edits them). */
  clientAgreed: boolean
  quotedCents: number
  /** Plans: set when the worker accepted while plans were on, so the job is counted for both sides (and taken back out if it is cancelled). */
  billCounted?: boolean
  note: string
  /** Copied from the request when the worker accepts, so jobs show their time without another read. */
  scheduledAt?: Timestamp
  /** True when the client reported that the worker did not show up (a no-show strike for the worker). */
  noShow?: boolean
  createdAt: Timestamp | null
  finalCents?: number
  doneAt?: Timestamp | null
  confirmedAt?: Timestamp | null
  cancelledBy?: 'worker' | 'client' | 'admin' | 'system'
  cancelReason?: string
  cancelledAt?: Timestamp | null
  /** True when the job was cancelled after the client had agreed to the price (counts as a strike). */
  cancelWasLate?: boolean
  reopenCount?: number
  autoConfirmed?: boolean
  disputeBy?: 'worker' | 'client'
  disputeReason?: string
  disputedAt?: Timestamp | null
  resolution?: string
}

export interface ReviewDoc {
  id: string
  requestId: string
  workerId: string
  clientId: string
  rating: number
  text: string
  createdAt: Timestamp | null
}

export type NotificationType = 'system' | 'claim' | 'agreed' | 'done' | 'confirmed' | 'reopened' | 'cancelled_by_worker' | 'cancelled_by_client' | 'reviewed' | 'new_request'

export interface NotificationDoc {
  id: string
  type: NotificationType
  requestId: string
  fromId: string
  message: string
  read: boolean
  createdAt: Timestamp | null
}

export type StrikeType = 'late_cancel' | 'no_response' | 'conduct' | 'warning' | 'dispute' | 'no_show'

export interface StrikeDoc {
  id: string
  userId: string
  role: Role
  type: StrikeType
  requestId: string
  note: string
  createdAt: Timestamp | null
  by: 'admin' | 'system'
}

/** One invitation. The document id is the invited person's uid, so each person can be invited once. */
export interface ReferralDoc {
  id: string
  inviterId: string
  inviteeRole: Role
  status: 'pending' | 'rewarded' | 'rejected'
  createdAt: Timestamp
  /** Set when the reward is granted (automatically after the invited client's first confirmed job, or by an admin). */
  rewardedAt?: Timestamp
  /** Free jobs given to the inviter, frozen at that moment. */
  freeJobs?: number
  adminId?: string
}
