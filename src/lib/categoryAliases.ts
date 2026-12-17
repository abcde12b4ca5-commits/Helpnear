import { doc, updateDoc } from 'firebase/firestore'
import { db } from './firebase'
import { matchKeysFor } from './geo'
import type { WorkerDoc } from './types'

/** Services that were merged into a broader one (old id -> the service that now includes it). Keep in sync with firebase/seed/data.mjs ("Merged into ..."). */
export const MERGED_INTO: Record<string, string> = {
  'window-cleaning': 'house-cleaning', 'trash-bin-cleaning': 'house-cleaning', 'move-out-cleaning': 'house-cleaning',
  'yard-cleanup': 'lawn-care', 'landscaping-mulching': 'lawn-care', 'gardening-planting': 'lawn-care',
  'dog-walking': 'pet-sitting',
  'tv-shelf-mounting': 'furniture-assembly', 'blinds-curtains': 'furniture-assembly', 'bike-help': 'furniture-assembly',
}

export const mergeCategoryIds = (ids: string[]): string[] => [...new Set(ids.map((i) => MERGED_INTO[i] ?? i))]
export const hasMergedCategories = (ids: string[]) => ids.some((i) => i in MERGED_INTO)

/** A worker who picked a service that has since been merged keeps receiving the same requests: their list moves to the broader service
 *  (the area they cover stays exactly the same). Best effort: if the save fails, the profile is left as it was and it is tried again next visit. */
export async function upgradeWorkerCategories(uid: string, w: WorkerDoc): Promise<WorkerDoc> {
  if (!hasMergedCategories(w.categories)) return w
  const cells = [...new Set(w.matchKeys.map((k) => k.split('|')[1]).filter((c): c is string => Boolean(c)))]
  const categories = mergeCategoryIds(w.categories)
  const confirmedCategories = mergeCategoryIds([...w.confirmedCategories, ...categories])
  const matchKeys = matchKeysFor(categories, cells)
  try {
    await updateDoc(doc(db, `workers/${uid}`), { categories, confirmedCategories, matchKeys })
    return { ...w, categories, confirmedCategories, matchKeys }
  } catch { return w }
}
