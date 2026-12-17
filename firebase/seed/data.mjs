import { readFileSync } from 'node:fs'
const BRAND = JSON.parse(readFileSync(new URL('../../src/config/brand.json', import.meta.url), 'utf8')).name

// Seed data. Coverage is nationwide: workers and requests are matched by ZIP + radius (public/zip, built by scripts/build-zips.mjs), there is no zones list.
const cat = (id, name, enabled, riskLevel, allowedServices, notes = '', blockedKeywords = [], requiresLicenseCheck = false) => ({
  id, name, enabled, riskLevel, requiresLicenseCheck, allowedServices, blockedKeywords, notes, disabledStates: [],
})

// Shown for trades that many states license. The site only displays what a worker writes about their own license; it does not check or vouch for it.
const LIC_NOTE = 'Licensing rules vary by state. Workers add their own license details, shown as self-reported and not verified by ' + BRAND + '.'

const HANDYMAN_BLOCKED = ['wiring', 'breaker', 'panel', 'circuit', 'outlet', 'plumbing', 'pipe', 'water heater', 'gas line', 'ac', 'hvac', 'furnace', 'refrigerant', 'irrigation', 'sprinkler']
const GENERAL_BLOCKED = ['wiring', 'breaker', 'gas line', 'refrigerant', 'hvac']
const NOTE_PERMITS = `Local permits may apply. Not verified by ${BRAND}.`

export const categories = [
  cat('house-cleaning', 'House cleaning', true, 'low', ['Regular cleaning', 'Deep cleaning', 'Move-in/move-out cleaning', 'Airbnb turnover cleaning', 'Interior and exterior window cleaning', 'Screen and track cleaning', 'Trash and recycling bin cleaning']),
  cat('window-cleaning', 'Window cleaning', false, 'low', [], 'Merged into House cleaning.'),
  cat('pressure-washing', 'Pressure washing', true, 'low', ['Driveways, patios, siding, fences']),
  cat('carpet-upholstery-cleaning', 'Carpet and upholstery cleaning', true, 'low', ['Carpet, rug and upholstery cleaning']),
  cat('painting', 'Painting', true, 'low', ['Interior painting', 'Exterior painting'], '', GENERAL_BLOCKED),
  cat('handyman', 'Handyman (general repairs)', true, 'low', ['Minor non-regulated repairs', 'Door and cabinet adjustments', 'Caulking, patching, small fixes'], 'Regulated work (electrical, plumbing, HVAC, gas, irrigation) is not allowed.', HANDYMAN_BLOCKED),
  cat('furniture-assembly', 'Assembly and mounting', true, 'low', ['Assembling flat-pack and ready-to-assemble furniture', 'Wall mounting TVs, shelves and mirrors (no new electrical wiring)', 'Hanging curtain rods, blinds and shades', 'Assembling and adjusting bicycles, basic tune-ups and flat repair'], '', GENERAL_BLOCKED),
  cat('tv-shelf-mounting', 'TV and shelf mounting', false, 'low', [], 'Merged into Assembly and mounting.'),
  cat('drywall-repair', 'Drywall repair and patching', true, 'low', ['Patching holes, texture matching, minor repair']),
  cat('flooring-installation', 'Flooring installation', true, 'low', ['Laminate, vinyl, tile'], NOTE_PERMITS),
  cat('fence-work', 'Fence repair and installation', true, 'low', ['Fence repair', 'Fence installation'], NOTE_PERMITS),
  cat('deck-work', 'Deck repair and building', true, 'low', ['Deck repair', 'Deck building'], NOTE_PERMITS),
  cat('gutter-cleaning', 'Gutter cleaning', true, 'low', ['Gutter cleaning and debris removal']),
  cat('lawn-care', 'Lawn, garden and yard', true, 'low', ['Mowing, edging, trimming', 'Leaves, brush and general yard cleanup. No tree removal.', 'Mulching, planting and bed edging', 'Weeding and garden bed care'], '', ['irrigation', 'sprinkler', 'tree removal', 'pesticide', 'herbicide']),
  cat('yard-cleanup', 'Yard cleanup', false, 'low', [], 'Merged into Lawn, garden and yard.'),
  // Added services (enabled). Workers pick the ones they offer; requests reach workers within their travel distance.
  cat('move-out-cleaning', 'Move-out and Airbnb cleaning', false, 'low', [], 'Merged into House cleaning.'),
  cat('garage-cleanout', 'Garage cleanout and organizing', true, 'low', ['Sorting and organizing', 'Cleanout of items you already own'], 'Hauling away waste is not included.', ['hazardous', 'asbestos', 'chemicals']),
  cat('home-organizing', 'Home organizing', true, 'low', ['Closets, pantries and rooms']),
  cat('pet-sitting', 'Pet care', true, 'low', ['In-home pet sitting', 'Drop-in visits', 'Dog walking'], 'Local rules and liability apply. Follow local leash rules. Not verified by ' + BRAND + '.'),
  cat('dog-walking', 'Dog walking', false, 'low', [], 'Merged into Pet care.'),
  cat('car-detailing', 'Mobile car detailing', true, 'low', ['Washing, interior cleaning']),
  cat('holiday-lights', 'Holiday light installation', true, 'low', ['Hanging decorative lights'], 'Ladder safety and liability apply.', GENERAL_BLOCKED),
  cat('landscaping-mulching', 'Landscaping and mulching', false, 'low', [], 'Merged into Lawn, garden and yard.'),
  cat('snow-removal', 'Snow removal', true, 'low', ['Shoveling driveways and walks']),
  // More everyday services that need no trade license in most states. Workers still follow their own state and city rules; see each note.
  cat('errand-running', 'Errands and personal shopping', true, 'low', ['Grocery pickup and shopping', 'Picking up and dropping off items'], 'Workers use their own vehicle. Not verified by ' + BRAND + '.', ['alcohol', 'prescription', 'cash withdrawal']),
  cat('laundry-help', 'Laundry, folding and ironing', true, 'low', ['Washing, folding and ironing clothes']),
  cat('trash-bin-cleaning', 'Trash bin cleaning', false, 'low', [], 'Merged into House cleaning.'),
  cat('event-setup-help', 'Event setup and party help', true, 'low', ['Setting up tables, chairs and decorations', 'Cleanup after the event'], 'No alcohol service or childcare. Not verified by ' + BRAND + '.', ['alcohol', 'bartend', 'childcare']),
  cat('photography', 'Photography for events and portraits', true, 'low', ['Event, family and product photography']),
  cat('home-tech-help', 'Home tech help', true, 'low', ['Wi-Fi, printer, TV and smart-device setup', 'Teaching how to use phones and computers'], 'No new in-wall wiring.', GENERAL_BLOCKED),
  cat('furniture-refinishing', 'Furniture painting and refinishing', true, 'low', ['Sanding, painting, staining and sealing furniture']),
  cat('bike-help', 'Bike assembly and tune-ups', false, 'low', [], 'Merged into Assembly and mounting.'),
  cat('house-sitting', 'House sitting and plant care', true, 'low', ['Plant watering, mail pickup and home check-ins'], 'Share keys only with people you trust. Not verified by ' + BRAND + '.'),
  cat('gardening-planting', 'Gardening and planting', false, 'low', [], 'Merged into Lawn, garden and yard.'),
  cat('sewing-alterations', 'Sewing and clothing alterations', true, 'low', ['Hemming, repairs and clothing alterations']),
  cat('blinds-curtains', 'Blinds and curtain installation', false, 'low', [], 'Merged into Assembly and mounting.'),
  // Still disabled: the app locks regulated categories until a license/legality check exists.
  cat('moving-labor', 'Moving help (labor only)', false, 'regulated', ['Loading and unloading only'], 'Household-goods mover rules NOT verified; keep disabled.'),
  // Regulated / high risk: keep disabled until a license-verification feature exists.
  cat('plumbing', 'Plumbing', false, 'regulated', ['Leaks, faucets and fixtures', 'Toilets, sinks and showers', 'Drain clearing', 'Pipe repair and replacement', 'Garbage disposals'], LIC_NOTE, [], true),
  cat('electrical', 'Electrical', false, 'regulated', ['Outlets, switches and light fixtures', 'Ceiling fans and lighting installation', 'Panel and breaker work', 'EV charger installation', 'Smoke and carbon monoxide detectors', 'Electrical troubleshooting and repair'], LIC_NOTE, [], true),
  cat('hvac', 'Heating and air conditioning (HVAC)', false, 'regulated', ['AC repair and installation', 'Furnace and heat pump service', 'Seasonal tune-ups', 'Duct cleaning and repair', 'Thermostat installation'], LIC_NOTE, [], true),
  cat('irrigation', 'Irrigation and sprinklers', false, 'regulated', ['Sprinkler repair and installation', 'Seasonal startup and winterizing', 'Drip systems'], LIC_NOTE, [], true),
  cat('household-moving', 'Household goods moving', false, 'regulated', [], 'State motor-carrier registration. Not verified.', [], true),
  cat('junk-hauling', 'Junk removal and hauling', false, 'high', ['Junk removal and hauling', 'Furniture and appliance pickup', 'Cleanouts'], LIC_NOTE, [], true),
  cat('pest-control', 'Pest control', false, 'regulated', ['Ant, roach and spider treatment', 'Rodent control', 'Termite inspection and treatment', 'Bed bugs'], LIC_NOTE, [], true),
  cat('locksmith', 'Locksmith', false, 'regulated', ['Lockout help', 'Lock changes and rekeying', 'Deadbolt and smart lock installation'], LIC_NOTE, [], true),
  cat('roofing', 'Roofing', false, 'high', ['Roof leak repair', 'Shingle repair and replacement', 'Flashing and vents'], LIC_NOTE, [], true),
  cat('tree-removal', 'Tree trimming and removal', false, 'high', ['Tree trimming and pruning', 'Tree and stump removal', 'Storm cleanup'], LIC_NOTE, [], true),
  cat('pool-service', 'Pool service', false, 'regulated', ['Pool cleaning and chemical balance', 'Pump and filter service', 'Opening and closing a pool'], LIC_NOTE, [], true),
  cat('appliance-repair', 'Appliance repair and installation', false, 'regulated', ['Washer and dryer repair', 'Refrigerator and freezer repair', 'Dishwasher, oven and range repair', 'Appliance installation'], LIC_NOTE, [], true),
  cat('water-heater', 'Water heaters', false, 'regulated', ['Water heater repair', 'Tank and tankless installation and replacement', 'Flushing and maintenance'], LIC_NOTE, [], true),
  cat('garage-door', 'Garage doors', false, 'high', ['Garage door repair, springs and tracks', 'Opener repair and installation', 'New garage door installation'], LIC_NOTE, [], true),
  cat('windows-doors-install', 'Windows and doors', false, 'high', ['Window and door replacement', 'Entry, patio and storm doors', 'Weatherstripping and sealing'], LIC_NOTE, [], true),
  cat('kitchen-bath-remodel', 'Kitchen and bath remodeling', false, 'regulated', ['Cabinets, countertops and backsplashes', 'Tile and flooring in kitchens and baths', 'Fixture and vanity replacement'], LIC_NOTE, [], true),
  cat('concrete-masonry', 'Concrete and masonry', false, 'high', ['Driveway, walkway and patio concrete', 'Brick, block and stone repair', 'Retaining walls'], LIC_NOTE, [], true),
  cat('insulation', 'Insulation', false, 'high', ['Attic, wall and crawl-space insulation', 'Air sealing'], LIC_NOTE, [], true),
  cat('siding', 'Siding and exterior repair', false, 'high', ['Siding repair and replacement', 'Soffit, fascia and trim'], LIC_NOTE, [], true),
  cat('waterproofing-foundation', 'Waterproofing and foundation', false, 'high', ['Basement waterproofing and drainage', 'Foundation crack repair', 'Sump pumps'], LIC_NOTE, [], true),
  cat('chimney-fireplace', 'Chimney and fireplace', false, 'regulated', ['Chimney sweeping and inspection', 'Fireplace and flue repair'], LIC_NOTE, [], true),
  cat('generator-install', 'Generators', false, 'regulated', ['Standby generator installation and service', 'Transfer switches'], LIC_NOTE, [], true),
  cat('water-filtration', 'Water filters and softeners', false, 'regulated', ['Whole-home filter and softener installation and service'], LIC_NOTE, [], true),
  cat('mold-remediation', 'Mold and water damage', false, 'regulated', ['Mold testing and removal', 'Water damage cleanup and drying'], LIC_NOTE, [], true),
  cat('home-security-install', 'Security cameras and smart home', false, 'regulated', ['Camera, doorbell and alarm installation', 'Smart locks and smart-home setup'], LIC_NOTE, [], true),
]

export const appConfig = {
  signupOpen: true,
  maintenanceMode: false,
  maxWorkersPerRequest: 5,
  requestExpiryHours: 72,
  maxCategoriesPerWorker: 5,
  revealContactOnClaim: true,
  chatEnabled: false,
  freeRequestsPerClient: 0,
  feesEnabled: false,
  referralEnabled: false,
  referralInviterPct: 50,
  referralInviteePct: 25,
  referralRewardDays: 90,
  referralMaxPerUser: 10,
  referralBadgeAt: 3,
  promotionFeeUsd: null,
}

const DRAFT = 'DRAFT: requires attorney review before launch. Not legal advice.\n\n'
export const legal = [
  {
    id: 'terms', title: 'Terms of Service', version: '0.1-draft', isDraft: true,
    body: DRAFT +
`1. What ${BRAND} is. ${BRAND} is a platform that connects people. We are not a contractor, employer or agent of any user. We do not set prices, supervise work or guarantee any outcome.

2. Eligibility. You must be at least 18 years old.

3. Your responsibility. Workers are solely responsible for their own licenses, permits, insurance, taxes and the quality and legality of their work. Clients are responsible for choosing whom to hire. Any license or insurance information on a profile is self-reported and is not verified by ${BRAND}.

4. Payments. Clients and workers agree on and settle payment directly. ${BRAND} does not handle job payments.

5. Prohibited services and content. You may not request or offer services that require a license you do not hold, illegal services, or services listed as unavailable on ${BRAND}. No harassment, fraud or misleading content.

6. Addresses and contact details. A worker sees only the general area of a request until the client agrees to that worker's price. After that, the worker sees the exact address and map pin for that job. ${BRAND} does not share phone numbers or email addresses between users. Do not misuse an address you receive, and do not use the service to collect other people's contact details.

7. Moderation and termination. We may remove content and suspend accounts that violate these terms or the Community Guidelines.

8. Fees. ${BRAND} is free at launch. We may later give each person a free allowance of jobs and then offer job packages (a set number of jobs for a fixed price, paid to ${BRAND}, never to the other user). A job counts when a worker accepts a request, and a cancelled job is given back. We will show prices before you buy and give advance notice before charging. Fees are not a payment for the work itself, which you settle directly with the other user.

9. Disclaimers and liability. The service is provided "as is". To the extent allowed by law, ${BRAND} is not liable for disputes, damages or losses between users. [ATTORNEY: limitation of liability wording]

10. Disputes. Governing law: [TO BE COMPLETED BY ATTORNEY]. Venue: [TO BE COMPLETED BY ATTORNEY].

11. Contact. [SUPPORT EMAIL], [MAILING ADDRESS]`,
  },
  {
    id: 'privacy', title: 'Privacy Policy', version: '0.1-draft', isDraft: true,
    body: DRAFT +
`What we collect: name, email, area (zone and optional ZIP code), request details, the exact address and map pin you enter for a job (this is precise location data), small photos you attach to a job, and the device addresses needed to send you notifications. We do not collect Social Security numbers. Payments for job packages, if they are turned on, are handled by a payment provider; we do not store card numbers.

How we use it: to run the service, match requests with workers, prevent abuse and communicate with you.

Who sees it: workers see the general area of a request. The exact address, map pin and job photos are shown only to you and to the worker you agree to. We do not share phone numbers or email addresses between users. Worker profiles are visible to signed-in users.

Service providers: we use Google Firebase (authentication, database and notifications), Cloudflare (hosting and server functions), a payment provider for job packages if they are turned on, an email service to send notifications to people who have no phone alerts turned on, and Cloudflare Web Analytics for cookie-free visit counts.

Your choices: contact us to access, correct or delete your information. [ATTORNEY: California and Texas privacy rights, retention, cookies, children]

We do not knowingly collect information from anyone under 18.

Contact: [SUPPORT EMAIL], [MAILING ADDRESS]`,
  },
  {
    id: 'guidelines', title: 'Community Guidelines', version: '0.1-draft', isDraft: true,
    body: DRAFT +
`Be honest and respectful. Describe jobs accurately. Only offer services you are qualified and legally allowed to perform. Do not request or offer regulated work (for example electrical, plumbing or HVAC) through ${BRAND}. Do not share other people's contact information. Report anything unsafe or misleading using the Report button. We may remove content or suspend accounts that break these guidelines.`,
  },
  {
    id: 'disclaimer', title: 'Disclaimer', version: '0.1-draft', isDraft: true,
    body: DRAFT +
`${BRAND} is a platform that connects people. We are not a contractor or an employer. We do not verify licenses, insurance, identity, skills or background of any user, and we do not guarantee any work or result. You are responsible for deciding whether to hire or work with anyone. Always confirm required licenses, permits and insurance yourself.`,
  },
]
