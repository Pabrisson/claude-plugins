// The engine's local API (immo.mjs serve) and the shapes of a search's files (references/search-files.md).

export type Point = [number, number]
// where a listing is: its source's place, or the user's (`by`: placed by hand or found by an OSINT case on its photos)
export type Location = {
  point: Point | null; accuracy: string | null; address: string | null; city: string | null; postcode?: string | null; neighborhood: string | null; iris: string | null
  by?: "hand" | "osint"; at?: string; osint?: { case: string; confidence: "high" | "medium" | "low" | null; radius_m: number | null } | null
}
// the place the user gives a listing (null: back to its source's); without an address, the engine takes the one at the point
export type NewLocation = { point: Point; address?: string | null; postcode?: string | null; city?: string | null } | null
export type Geometry = { type: "Polygon" | "MultiPolygon"; coordinates: unknown }
export type Status = "to_visit" | "visited" | "offer" | "dropped" | null
export type PropertyType = "flat" | "house" | "land" | "parking" | "premises"
// a message of a listing's conversation: the user's (from: me, a draft until sent_at) or the agency's or seller's
// (from: them, received); `to` names the other side: who wrote it, or who it goes to (a list when several)
export type Channel = "email" | "sms" | "phone" | "visit"
// a document a message carries, `file` its path in the search's folder (served under /api/s/<slug>/)
export type Doc = { id: string; name: string; size: number; file: string; type?: string }
export type Message = { id: string; date: string; from?: "me" | "them"; kind: "contact" | "offer" | "question" | "visit" | "reply" | "follow_up" | "documents" | "other"; channel?: Channel | null; amount: number | null; to: string | string[] | null; text: string; sent_at: string | null; documents?: Doc[] }
// its documents base64, the text optional with them
export type NewMessage = { from: "me" | "them"; to?: string | string[]; channel: Channel; date: string; text: string; amount?: number; sent?: boolean; documents?: { name: string; data: string; type?: string }[] }

export type Listing = {
  id: string
  se_id: string | null
  source: "stream-estate" | "websearch" | "pasted" | "manual"
  property_type?: PropertyType
  // an advert per portal: last crawled by Stream Estate, and what the link check found (lib/listings.js deadAd)
  urls: { url: string | null; source: string | null; published_at: string | null; expired_at: string | null; last_seen_at?: string | null; checked_at?: string; gone_at?: string; favorites: number | null; urgent: boolean }[]
  title: string | null
  description: string | null
  price: number | null
  net_price: number | null
  area: number | null
  land_area?: number | null
  price_per_m2: number | null
  rooms: number | null
  bedrooms: number | null
  floor: number | null
  floors: number | null
  last_floor: boolean | null
  dpe: { energy: string | null; energy_value: number | null; ghg: string | null }
  construction_year: number | null
  lots: number | null
  condition: string | null
  new_build: boolean | null
  legal_proceedings?: boolean | null
  features: Record<string, boolean | null | string | string[]>
  outdoor_area: number | null
  location: Location
  // « Préciser l'adresse »: the source's own place, kept aside while the user's is in `location` (engine lib/listings.js locate)
  location_source?: Location
  fees: { agency: { amount: number | null; percentage: number | null; included: boolean | null; paid_by: string | null } | null; condo_yearly: number | null; property_tax: number | null }
  status: string
  // its agency or seller, and the people the user added to the conversation (`by: added`), each with a free `role`
  publishers: { type: string | null; name: string | null; card: string | null; phone: string | null; email: string | null; website: string | null; role?: string | null; by?: "hand" | "added" }[]
  // the portal's gallery, and Stream Estate's copies when they were not shown (they stay after the portal's go)
  pictures: string[]
  se_pictures?: string[]
  // the user's photos (dropped on the dossier's photos), and the portal's downloaded once it expired: files of the search's folder
  my_pictures?: Doc[]
  kept_pictures?: string[]
  published_at: string | null
  urgent: boolean
  favorites: number | null
  price_changes: { date: string; from: number; to: number; pct: number | null }[]
  first_seen: string
  price_history: { date: string; price: number }[]
  changes: { date: string; kind: "new" | "price_drop" | "price_rise" | "status" | "expired"; from: number | string | null; to: number | string | null }[]
  my_status: Status
  // the user's star, apart from the status
  favorite?: boolean
  // the user's free labels, to group listings (components/labels)
  labels?: string[]
  // when the user first opened it (« Nouveau » until then)
  seen_at?: string | null
  notes: string
  // the notes before each change, for « Restaurer »: the last 30, oldest first, each change a .diff in the search's
  // folder (`diff`, engine lib/notes.js); `notes` rebuilt from it by the server, null when the notes no longer hold it
  notes_history?: { date: string; by: "user" | "agent" | "restore"; diff: string; notes: string | null }[]
  messages?: Message[]
  building?: {
    ban: string | null
    dpe: { number: string; date: string; energy: string; ghg: string; area: number; floor: number | null; kwh: number; cost: number; heating: string; year: number | null }[]
    dpe_match: string | null
    dpe_cost_yearly: number | null
    construction_year: number | null
    copro: Copro | null
    risks: Risks | null
    sales: { id: string; date: string; price: number; area: number; ppm2: number; rooms: number | null }[]
  }
}

export type Stats = { count: number; median_ppm2: number | null; q1: number | null; q3: number | null; median_price: number | null; by_quarter: { quarter: string; count: number; median_ppm2: number }[] }
export type Sale = { id: string; type?: PropertyType; date: string; price: number; area: number | null; rooms: number | null; ppm2: number; point: Point; address: string }
// how the median moved: its last 12 months against the 12 months one and three years before
export type Trend = { to: string; median_ppm2: number | null; y1: number | null; y3: number | null }
export type Street = { code_voie: string; name: string; count: number; median_ppm2: number; point: Point; change: number | null; distance: number | null }
export type Dvf = {
  commune: Stats; zone: Stats; street: Stats | null; recent: Stats; years: string[]; points: Sale[]
  trend?: { zone: Trend | null; commune: Trend | null }
  by_rooms?: { scope: "recent" | "zone"; rows: { rooms: number; count: number; median_price: number; median_area: number; median_ppm2: number }[] }
  streets?: Street[]
}
// the commune's context: the DPE of the zone per class, the property tax rates (%), the homes authorised each year
export type DpeClasses = { scope: "zone" | "commune"; flat: Record<string, number>; house: Record<string, number> }
export type Tax = { year: number; city: string; commune: number; epci: number; epci_name: string; total: number; waste: number; france: number | null }
export type Housing = { release: string | null; years: { year: number; authorised: number | null; started: number | null }[] }
type Failed = { error: string }
// the carte des loyers of the commune: € per m² a month, charges included
export type Rent = { per_m2: number; low: number; high: number; scope: string; observations: number } | null
export type Market = {
  updated?: string
  alsace_moselle?: boolean
  dvf?: Partial<Record<PropertyType, Dvf>> | null
  rent?: { year: number; flat: Rent; flat_small: Rent; flat_large: Rent; house: Rent } | { error: string }
  context?: { dpe: DpeClasses | Failed; tax: Tax | Failed | null; housing: Housing | Failed }
  // the zone's asking €/m² (market -p, the paid API): over two years, and month by month
  stream?: { updated: string; type?: PropertyType; median: number | null; average: number | null; series: Record<string, number> }
}
export type Poi = { cat: string; kind: string; name: string | null; point: Point }
// a DPE of the last 12 months in the zone (ADEME)
export type DpeRow = { number: string; date: string; energy: string; type: "flat" | "house"; area: number | null; address: string | null; ban: string | null; point: Point }
// an energy audit of the last 12 months (ADEME): due to sell a house or a whole building (`building`, its area the
// building's) rated E, F or G, or made for a renovation grant
export type AuditRow = { number: string; date: string; energy: string; type: "flat" | "house"; building: boolean; area: number | null; period: string | null; address: string | null; ban: string | null; point: Point }
// a building permit authorised in the last 12 months (Sitadel): homes built (PC, or a prior declaration DP), a
// demolition (PD), a plot divided (PA); placed by the BAN
export type PermitKind = "build" | "demolish" | "develop"
export type PermitRow = { number: string; kind: PermitKind; form: "PC" | "DP" | "PD" | "PA"; date: string; homes: number | null; demolished: number | null; land: number | null; address: string; ban: string | null; point: Point }
// a source's row the « Prospection » map shows, and the follow-up sends it
export type MapRow = { kind: "dpe"; row: DpeRow } | { kind: "audit"; row: AuditRow } | { kind: "permit"; row: PermitRow }
// an address of the « Estimations » (engine lib/odds.js addressOdds): its DPE (those of a day together, `rows`), audits
// and permits each with their chance, its IRIS and its share of sales (with a DPE), out of the search's zone or not, its
// odds of going on sale soon
export type OddsPlace = { key: string; point: Point; address: string | null; iris: string | null; out: boolean; sale: number | null; odds: number; signals: (MapRow & { p: number; rows?: DpeRow[] })[] }
// a box of the map's odds (GET /api/odds, references/data-sources.md): its IRIS with their census, DVF sales, odds and
// prices, its communes, its DPE, energy audits and building permits of the last 12 months, and the sources that failed
export type Census = {
  year: number; homes: number | null; main: number | null; owners: number | null; owner_years: number | null; married: number | null; pacsed: number | null; cohabiting: number | null; widowed: number | null; divorced: number | null; alone_55_79: number | null; alone_80: number | null
  vacant?: number | null; secondary?: number | null; before_1946?: number | null; oil?: number | null; settled_10?: number | null
}
export type IrisOdds = { code: string; name: string; insee: string; commune: string; kind: string; geometry: Geometry; census: Census | null; sold: number | null; odds: number | null; successions: number | null; separations: number | null; ppm2?: number | null; ppm2_flat?: number | null; ppm2_house?: number | null }
export type Odds = { bbox: number[]; years: string[]; failed: string[]; iris: IrisOdds[]; communes: { insee: string; name: string; alsace_moselle: boolean }[]; dpe: DpeRow[]; audits: AuditRow[]; permits: PermitRow[] }
// a parcel of the « Cadastre » tab (GET /api/cadastre, references/data-sources.md): API Carto's record (IGN; null when it
// failed) and the mutations DVF has on it, each as it is (every nature, its locals, its land), the sources that failed
export type ParcelRecord = { idu: string; commune: string; insee: string; arrondissement: string | null; prefix: string; section: string; number: string; sheet: number; area: number; geometry: Geometry }
export type ParcelSale = { id: string; date: string; nature: string; price: number | null; parcels: string[]; locals: { type: "flat" | "house" | "premises" | "outbuilding"; area: number | null; rooms: number | null }[]; land: number | null; address: string | null }
export type Copro = { number: string; name: string; address: string; lots: number; dwellings: number; parking: number; period: string; syndic: string | null; syndic_name: string | null }
export type Risks = { natural: { key: string; label: string }[]; technological: { key: string; label: string }[]; url: string | null }
// what the urban plan (PLU, PLUi, carte communale) and the public easements say of a parcel (GPU)
export type Urbanism = { document: { kind: string; name: string; id: string; file: string } | null; rnu: boolean; zones: { label: string; name: string | null; kind: string | null; date: string | null }[]; prescriptions: { label: string; value: string | null }[]; infos: string[]; easements: { kind: string; name: string | null }[] }
// a building group of the parcel (BDNB)
export type ParcelBuilding = { id: string; address: string | null; use: string | null; year: number | null; levels: number | null; height: number | null; homes: number | null; footprint: number | null; walls: string | null; roof: string | null; heating: string | null; dpe: string | null; dpe_classes: Record<string, number>; clay: string | null; monument: boolean; copro: string | null }
// the category of a legal person holding rights on the parcel, never its name
export type OwnerKind = "state" | "local" | "public" | "social" | "sci" | "civil" | "condo" | "association" | "company" | "other"
export type Cadastre = {
  idu: string; parcel: ParcelRecord | null; dvf: { sales: ParcelSale[]; years: string[]; alsace_moselle: boolean } | null; urbanism: Urbanism | null; permits: (PermitRow & { parcels: string[] })[] | null
  buildings: ParcelBuilding[]; owners: Partial<Record<OwnerKind, number>>; copro: Copro | null; risks: Risks | null; middle: Point | null; failed: string[]
  dpe: { number: string; date: string; energy: string; ghg: string | null; area: number | null; floor: number | null; address: string | null }[] | null
  audits: { number: string; date: string; energy: string; building: boolean; area: number | null }[] | null
}
// the parcels of a commune with a DVF mutation, each with its latest (GET /api/cadastre/sold)
export type SoldKind = "flat" | "house" | "premises" | "parking" | "land" | "other"
export type Sold = Record<string, { date: string; price: number | null; kind: SoldKind; count: number }>
export type Area = {
  center?: Point
  pois?: Poi[] | { error: string }
  risks?: { natural: { key: string; label: string }[]; technological: { key: string; label: string }[] } | { error: string } | null
  crime?: { commune: { year: number; rows: { indicator: string; count: number | null; rate: number | null }[] } | null; department: { year: number; rows: { indicator: string; count: number | null; rate: number | null }[] } | null } | { error: string }
  income?: Record<"local" | "department" | "france", { geo: string; year: string; median: number | null; poverty: number | null } | null>
  iris?: { code: string; name: string } | null
  isochrones?: { place: string; profile: "pedestrian" | "car"; minutes: number; geometry: Geometry | null }[]
  places?: { label: string; address: string; point: Point }[]
  dpe_recent?: DpeRow[] | { error: string }
  audit_recent?: AuditRow[] | { error: string }
  permit_recent?: PermitRow[] | { error: string }
}
export type Search = {
  slug: string
  query: string
  label: string
  mode: "stream-estate" | "classic"
  types?: PropertyType[]
  type: string
  point: Point
  insee: string
  city: string
  district: string | null
  street: { name: string; code_voie: string } | null
  // the place's BAN id: a street's for a search along a street
  ban: string
  zone: { how: string; kind: "radius" | "polygon"; center?: Point; radius_m?: number; geometry: Geometry; label: string }
  criteria: Criteria
  stream: { total: number; counted_at: string } | null
  last_fetch: string | null
  last_refresh: string | null
  last_visit: string | null
  // a Stream Estate alert skill-immo 1.6 and before made: only the agent deletes it (alert delete)
  alert?: { searches: { id: string; type: PropertyType }[] } | null
}
export type Criteria = Partial<Record<"budget_min" | "budget_max" | "area_min" | "area_max" | "rooms_min" | "rooms_max" | "floor_min" | "land_min", number>> & { dpe_max?: string; elevator?: boolean; outdoor?: boolean }
// the search's news (feed.json), newest first: a recent DPE no listing matches, Stream Estate listings to fetch, fetched
// ones that changed on the portals since the last refresh (the server's free counts)
// (`outside`: found at an alert's place, outside the zone; « listings » and « changed » were the API's counts in 1.7);
// a new energy audit or building permit of the zone or of an alert's place
export type News = { date: string } & ({ kind: "dpe"; dpe: DpeRow; outside?: boolean } | { kind: "audit"; audit: AuditRow; outside?: boolean } | { kind: "permit"; permit: PermitRow; outside?: boolean } | { kind: "listings" | "changed"; count: number; added: number })
export type Feed = { read_at: string | null; read?: string[]; stream: { total: number; counted_at: string } | null; changed?: { since: string; total: number; refresh?: number; counted_at: string }; items: News[] }
// the search's alerts (alerts.json, engine lib/alerts.js): the default ones turned off, the user's own
export type AlertEvent = "dpe" | "audit" | "permit" | "new" | "price_drop" | "price_rise" | "status" | "expired"
export type AlertField = "street" | "type" | "energy" | "area" | "price" | "price_per_m2" | "rooms" | "change_pct" | "favorite" | "my_status" | "criteria" | "building" | "permit_kind" | "homes"
export type Condition = { field: AlertField; op: string; value: string | number | boolean }
// where an alert watches: the search's zone, or (a source's event) a street, a commune, a circle
export type Place = { how: "zone" } | { how: "street"; ban: string; label: string; point: Point } | { how: "commune"; insee: string; label: string; point: Point } | { how: "radius"; radius_m: number; label: string; point: Point }
export type Alert = { id: string; name: string; event: AlertEvent; place?: Place; conditions: Condition[]; enabled: boolean; builtin?: boolean }
export type Alerts = { off?: string[]; custom?: Alert[] }
export type SearchData = { search: Search; listings: Listing[]; market: Market; area: Area; alerts: Alerts; feed: Feed; unread: number; version: number }
// the account as Stream Estate's console shows it: the euros deposited, « API items returned » as of `at`, the top-ups
export type Account = { deposited: number; items: number; at: string; topups: { date: string; eur: number }[] }
export type Profile = { max_fetch: number; account?: Account; buyer?: Buyer; down_payment: number; net_income_monthly: number; other_loans_monthly: number; rate: number; years: number; insurance_rate: number; notary_old: number; notary_new: number; eur_per_credit: number; monthly_credit_cap: number; weights?: Partial<Record<ScoreKey, number>>; places: { label: string; address: string; point: Point }[] }
// the buyer of a first contact (« Rédiger une prise de contact »), each text as the message says it
export type Buyer = Partial<Record<"project" | "situation" | "timing" | "financing" | "name" | "phone" | "email", string>>
export type ScoreKey = "price" | "budget" | "energy" | "transport" | "travel" | "outdoor"
export type UsageEntry = { date: string; route: string; credits: number | null; results: number; search: string | null; by?: "auto" }
// the dashboard's settings (« Réglages », .settings.json): the watch every so many minutes (0: off) and its pause, the API, the
// automatic fetch and its credits a month, the notifications, the reading
export type Settings = { watch_minutes: number; watch_paused: boolean; api: boolean; auto_fetch: boolean; auto_credits: number; notify: boolean; sound: boolean; quiet: [string, string] | null; read_on_open: boolean; keep_days: number }
export type State = {
  home: string
  // the API may be called: the key is there and it is on in the settings
  stream_estate: boolean
  has_key: boolean
  // the tests' fake API the server talks to (test/demo.mjs), null with the real one
  test_api: string | null
  settings: Settings
  // paused: no next watch, its period kept
  watch: { last: string | null; next: string | null; running: boolean; paused?: boolean }
  costs: Record<string, { credits: number | null; per?: string; note?: string }>
  usage: {
    month: number; last30: number; unknown: number; cap: number; eur_per_credit: number; max_fetch: number; by_search: Record<string, { calls: number; credits: number }>; by_route: Record<string, { calls: number; credits: number }>; by_month: Record<string, number>
    // the account, with the items the log counted since the console was read (`since`), the euros and items left;
    // the credits a day (60 days)
    account: (Account & { since: number; used: number; left: number; left_items: number }) | null
    daily: Record<string, number>
    // the automatic fetch's credits a day (60 days) and a month; all the credits per use, since the start
    daily_auto: Record<string, number>
    monthly_auto: Record<string, number>
    by_use: Partial<Record<"fetched" | "counts" | "asking" | "alert" | "other", { calls: number; credits: number; unknown: number }>>
  }
  // what each search has to fetch, from the latest free counts
  pending: { slug: string; label: string; on: boolean; added: number; changed: number }[]
  log: UsageEntry[]
}
export type SearchSummary = { slug: string; label: string; mode: "stream-estate" | "classic"; types?: PropertyType[]; zone: string; created: string; listings: number; online: number }
export type Estimate = { what: string; route: string; credits: number | null; eur: number | null; unknown: boolean; spent: number; cap: number; remaining: number }
// a place of Géoplateforme's autocomplete, at its point x (lon), y (lat)
export type Hit = { fulltext: string; kind: string; city: string; zipcode: string; x: number; y: number }
export type RunResult = { code: number; out: string; err: string; estimate?: Estimate }

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  // the server's error, with what it adds (a 409's id)
  if (!res.ok) { const b = await res.json().catch(() => null); throw Object.assign(new Error(b?.error ?? `${res.status}`), b) }
  return res.json()
}
const post = <T>(url: string, body: unknown) => json<T>(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })

export const api = {
  state: () => json<State>("/api/state"),
  searches: () => json<SearchSummary[]>("/api/searches"),
  search: (slug: string) => json<SearchData>(`/api/s/${slug}`),
  version: (slug: string) => json<{ version: number; unread: number }>(`/api/s/${slug}/version`),
  // all of them, or those keys
  readFeed: (slug: string, keys?: string[]) => post<object>(`/api/s/${slug}/feed/read`, keys ? { keys } : {}),
  saveAlerts: (slug: string, a: Alerts) => post<Alerts>(`/api/s/${slug}/alerts`, a),
  // the DPE, audits or permits of the alert's event at its place
  previewAlert: (slug: string, a: Alert) => post<{ count: number; items: (DpeRow | AuditRow | PermitRow)[] }>(`/api/s/${slug}/alerts/preview`, a),
  place: (how: "street" | "commune" | "radius", q: string, radius?: number) => json<Place>(`/api/place?${new URLSearchParams({ how, q, ...(radius ? { radius: `${radius}` } : {}) })}`),
  saveSettings: (s: Partial<Settings>) => post<Settings>("/api/settings", s),
  watchNow: () => post<{ last: string; next: string | null }>("/api/watch", {}),
  cache: (clear = false) => json<{ files: number; bytes: number }>("/api/cache", clear ? { method: "DELETE" } : undefined),
  deleteSearch: (slug: string) => json<object>(`/api/s/${slug}`, { method: "DELETE" }),
  visit: (slug: string) => post<{ last_visit: string | null }>(`/api/s/${slug}/visit`, {}),
  listing: (slug: string, id: string, body: { my_status?: Status; favorite?: boolean; labels?: string[]; seen?: boolean; notes?: string; restore?: boolean; contact?: { index?: number; name: string; role: string; phone: string; email: string } | { index: number; delete: true }; message?: { id: string; sent?: boolean; delete?: boolean; document?: { id: string; type: string } } | { add: NewMessage }; location?: NewLocation; photos?: { add: { name: string; data: string }[] } | { delete: string } }) => post<Listing>(`/api/s/${slug}/listings/${id}`, body),
  profile: () => json<Profile>("/api/profile"),
  // `account_set`: money added (€), or the console's figures (€ deposited, items returned: dated now by the server)
  saveProfile: (p: Partial<Profile> & { account_set?: { topup?: number; deposited?: number; items?: number } }) => post<Profile>("/api/profile", p),
  addListing: (slug: string, body: Record<string, unknown>) => post<Listing>(`/api/s/${slug}/listings`, body),
  // the zone drawn on the map, kept as a draft until the agent applies it
  saveZone: (slug: string, geometry: Geometry) => post<{ geometry: Geometry }>(`/api/s/${slug}/zone`, { geometry }),
  autocomplete: (q: string) => json<Hit[]>(`/api/autocomplete?q=${encodeURIComponent(q)}`),
  // the address at a point: its house number within 40 m, else its street
  reverse: (point: Point) => json<{ address?: string; postcode?: string; city?: string }>(`/api/reverse?point=${point.join(",")}`),
  odds: (bbox: number[], signal?: AbortSignal) => json<Odds>(`/api/odds?bbox=${bbox.join(",")}`, { signal }),
  cadastre: (idu: string, signal?: AbortSignal) => json<Cadastre>(`/api/cadastre?idu=${idu}`, { signal }),
  // the parcel at a point (a listing's), with all of it
  cadastreAt: (point: Point, signal?: AbortSignal) => json<Cadastre>(`/api/cadastre?point=${point.join(",")}`, { signal }),
  sold: (insee: string) => json<Sold>(`/api/cadastre/sold?insee=${insee}`),
  // a commune's recent DPE (the « Cadastre » map's layer)
  dpe: (insee: string) => json<DpeRow[]>(`/api/dpe?insee=${insee}`),
  run: (body: { cmd: string; slug?: string; args?: Record<string, string | number | boolean>; estimate?: boolean; accept_unknown?: boolean }) => post<RunResult>("/api/run", body),
}

// a file of the search's folder (a document, a photo kept), as the engine serves it
export const fileUrl = (slug: string, file: string) => `/api/s/${slug}/${file.split("/").map(encodeURIComponent).join("/")}`
export const docUrl = (slug: string, d: Doc) => fileUrl(slug, d.file)
// a file the engine takes in a JSON body
export const base64 = (f: File) => new Promise<string>((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] ?? ""); r.onerror = () => ko(r.error); r.readAsDataURL(f) })

// a listing's own page, /<slug>/annonce/<id>, and the listing a URL is about
export const listingUrl = (slug: string, id: string) => `/${slug}/annonce/${encodeURIComponent(id)}/`
export const listingOfUrl = () => { const [, page, id] = location.pathname.split("/").filter(Boolean); return page === "annonce" && id ? decodeURIComponent(id) : null }

// the search a URL is about: /<slug>/
export const slugOfUrl = () => location.pathname.split("/").filter(Boolean)[0] ?? null
// the page without a search (« Explorer » on the home page): /explorer/, its
// « Prospection » and « Cadastre » tabs only. The engine never gives a search that slug.
export const EXPLORE_SLUG = "explorer"
export const EXPLORE = slugOfUrl() === EXPLORE_SLUG
