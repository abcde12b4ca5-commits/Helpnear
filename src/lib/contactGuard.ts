// Keeps clients and workers from trading contact details outside the platform.
// The same idea is enforced a second time by firestore.rules (function noContact), so editing the page code cannot skip it.
// Honest limit: no filter can stop every creative trick (a number written as a picture, or said out loud at the door).
// This one catches digits (any alphabet, spaced or dotted), spelled-out numbers, e-mails, links, handles and "call me" phrases.

const ZERO_WIDTH = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g
const ARABIC_DIGITS = /[\u0660-\u0669]/g
const PERSIAN_DIGITS = /[\u06F0-\u06F9]/g
const FULLWIDTH_DIGITS = /[\uFF10-\uFF19]/g

const WORD_DIGITS: Record<string, string> = {
  zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  صفر: '0', واحد: '1', اتنين: '2', اثنين: '2', تلاتة: '3', ثلاثة: '3', اربعة: '4', أربعة: '4', خمسة: '5', ستة: '6', سبعة: '7', تمانية: '8', ثمانية: '8', تسعة: '9',
}

/** Digits of every alphabet become 0-9, hidden characters disappear, case is ignored. */
export function normalize(text: string): string {
  return text
    .replace(ZERO_WIDTH, '')
    .replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(PERSIAN_DIGITS, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(FULLWIDTH_DIGITS, (d) => String(d.charCodeAt(0) - 0xff10))
    .toLowerCase()
}

const APPS = /(whats\s?app|wa\.me|telegram|t\.me\/|snap\s?chat|instagram|insta\b|facebook|messenger|viber|wechat|signal app|tiktok|discord|skype|imo\b|واتس|تليجرام|تلجرام|سناب|انستجرام|انستا|فيسبوك|فيس بوك|ماسنجر)/
const PHRASES = /(call me|text me|ring me|my (phone|cell|mobile|number|email|e-mail|whatsapp)|phone number|dm me|message me on|reach me at|contact me at|hit me up|email me|e-?mail me|رقمي|رقم تليفوني|رقم هاتفي|كلمني|اتصل بي|اتصل بيا|كلمني على|ابعتلي)/
const EMAIL = /[a-z0-9._%+-]+\s?(@|\(at\)|\[at\]|\sat\s)\s?[a-z0-9-]+\s?(\.|\(dot\)|\[dot\]|\sdot\s)\s?[a-z]{2,}/
const LINK = /(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|io|me|app|ly|us|co|info|biz)(\/|\b))/
const HANDLE = /(^|[^a-z0-9])@[a-z0-9_.]{3,}/

/** True when the text contains (or tries to hide) a way to reach someone outside the platform. */
export function containsContact(raw: string): boolean {
  if (!raw) return false
  const t = normalize(raw)
  // 7 digits in a row, or 9 digits split by spaces, dots, dashes or brackets ("555 123 4567", "(555) 123-4567")
  if (/[0-9]{7}/.test(t) || /[0-9]([ .()_-]{0,2}[0-9]){8}/.test(t)) return true
  // numbers spelled out: "five five five one two three four"
  const words = t.split(/[^a-z\u0600-\u06ff0-9]+/).filter(Boolean)
  let run = 0
  for (const w of words) {
    if (WORD_DIGITS[w] !== undefined || /^[0-9]$/.test(w)) { run += 1; if (run >= 6) return true } else run = 0
  }
  return EMAIL.test(t) || LINK.test(t) || HANDLE.test(t) || APPS.test(t) || PHRASES.test(t)
}

export const CONTACT_MESSAGE =
  'For everyone’s safety, phone numbers, emails, links and social handles are not allowed here. Describe the job and the place instead. Everything is arranged inside Helpnear.'

/** Returns an error message for the first field that contains contact details, or null when all are clean. */
export function firstContactProblem(fields: Record<string, string | undefined>): string | null {
  for (const [label, value] of Object.entries(fields)) if (value && containsContact(value)) return `${label}: ${CONTACT_MESSAGE}`
  return null
}
