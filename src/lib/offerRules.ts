import type { OfferDoc } from './types'

/** Price changes allowed in one negotiation (the worker's first price counts as 1). Keep in sync with firestore.rules. */
export const MAX_OFFER_ROUNDS = 3

/** True while one more price can still be sent. After that the other side can only agree or decline. */
export const canCounter = (o: OfferDoc): boolean => o.status === 'open' && o.round < MAX_OFFER_ROUNDS

/** Plain-language state of one negotiation, written for the person looking at it. */
export function offerLabel(o: OfferDoc, viewer: 'worker' | 'client'): string {
  if (o.status === 'declined') return viewer === 'worker' ? 'The client declined your price.' : 'You declined this price.'
  if (o.status === 'withdrawn') return viewer === 'worker' ? 'You withdrew your price.' : 'The worker withdrew the price.'
  if (o.status === 'agreed') return 'Deal made.'
  if (o.lastBy === 'worker' && !o.clientOk) return viewer === 'client' ? 'The worker suggests another price. Agree, send your own price, or decline.' : 'Waiting for the client to answer your price.'
  if (o.lastBy === 'client') return viewer === 'worker' ? 'The client sent a price. Accept it to take the service, or send another price.' : 'Waiting for the worker to answer your price.'
  return viewer === 'worker' ? 'The client agreed to your price. Confirm to take the service.' : 'You agreed. Waiting for the worker to confirm.'
}
