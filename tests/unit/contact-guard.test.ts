import { describe, expect, it } from 'vitest'
import { containsContact } from '../../src/lib/contactGuard'

describe('contact guard', () => {
  it.each([
    'call me on 5551234567', '(555) 123-4567', '555.123.4567', '+1 555 123 4567', 'my number is ٠١٠١٢٣٤٥٦٧٨', 'zero five five five one two three four',
    'bob@example.com', 'bob at example dot com', 'https://wa.me/123', 'www.mysite.com', 'visit mysite.com', 'add me on instagram', 'whatsapp me', '@bobby_99',
    'text me later', 'ابعتلي واتساب', 'five 5 5 one 2 3 4',
  ])('blocks: %s', (t) => expect(containsContact(t)).toBe(true))

  it.each([
    'Clean a 2 bedroom apartment, about 900 sq ft, two bathrooms', 'Mow the front lawn (about 40 x 30 ft) and edge the sidewalk', 'Paint 3 rooms, white, two coats, ladder needed',
    '14 Oak Street, 2nd floor, door B', 'Blue gate next to the pharmacy', 'Budget $120', 'Arrive around 9 am, please park on the left',
  ])('allows: %s', (t) => expect(containsContact(t)).toBe(false))
})
