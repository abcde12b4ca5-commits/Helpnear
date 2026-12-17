# Invite program

**What it is.** Every signed-in person has a link `/signup?ref=<their uid>`. A person who signs up with it is recorded as invited (`referrals/{invitedUid}`, status `pending`). After the invited person's first confirmed job, an admin checks the case and approves the reward in **Admin > الدعوات**. The **inviter** then receives the free jobs the admin chose when approving (added to their job limit; see `decideReferral` in `src/lib/referrals.ts`). Older text about percentage discounts no longer applies.

**Switched off by default.** Turn it on in **Admin > الإعدادات**: `نظام الدعوات مفعّل`. Also set there: the discount % for the inviter and for the invited person, how many days it lasts after fees start, the most invites rewarded per person, and how many rewarded invites give the Community builder badge.

**What the rules guarantee** (`firebase/firestore.rules`, `referrals`): an invitation can only be created by the invited person, within one day of their sign-up, once, never for themselves, only for an existing inviter, and always as `pending`. Only an admin can approve or reject, only while pending, with percentages 0 to 100 and days 1 to 3650. Only the inviter, the invited person and admins can read it. Nothing can be deleted.

**What it does not do.** It does not detect fake accounts by itself. The admin decides, the per-person cap limits the damage, and the Terms text should say rewards can be refused. When fees are switched on, the code that charges them must read the `rewarded` invitations (`inviterPct`/`inviteePct`, `days`, `rewardedAt`) and apply the discount; that part does not exist yet.

**Deploy order.** 1) Publish the rules (`firebase deploy --only firestore:rules`, or paste `firebase/firestore.rules` in the Firebase console). 2) Deploy the site. 3) Turn the program on in Settings. Without step 1 the invite link still works but invitations are not recorded (the sign-up itself is never affected).
