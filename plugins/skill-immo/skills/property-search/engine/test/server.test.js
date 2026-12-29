import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import test from 'node:test'
import { ENGINE, fakeStreamEstate, property, searchesFolder } from './helpers.js'

// the dashboard server on a free port, over a throwaway searches folder and the fake Stream Estate
const api = await fakeStreamEstate()
const { home, dir } = searchesFolder(), port = 41700 + Math.floor(Math.random() * 300)
// the zone's DPE as the last refresh saw them: one, so that the watch at the server's start finds the other; no audit
// nor permit yet, so that it finds the zone's
const ademe = path.join(home, '.cache/ademe'), dpe = JSON.parse(fs.readFileSync(path.join(ademe, fs.readdirSync(ademe).find(f => f.startsWith('recent-'))), 'utf8'))
fs.writeFileSync(path.join(dir, 'area.json'), JSON.stringify({ dpe_recent: dpe.filter(d => d.number === '2669E0000002B'), audit_recent: [], permit_recent: [] }))
const server = spawn(process.execPath, [ENGINE, 'serve'], { env: { ...process.env, IMMO_DIR: home, IMMO_PORT: `${port}`, IMMO_NOTIFY: '0', IMMO_LINKS: '0', STREAM_ESTATE_BASE: api.url, STREAM_ESTATE_API_KEY: 'test-key' } })
const base = `http://127.0.0.1:${port}`
test.after(() => { server.kill(); api.close() })

const up = async () => { for (let i = 0; i < 50; i++) { if (await fetch(base + '/__immo').then(() => true, () => false)) return; await new Promise(ok => setTimeout(ok, 100)) } }
const post = (p, body, headers = {}) => fetch(base + p, { method: 'POST', headers, body: JSON.stringify(body) })

test('the searches, one search, the state without the key', async () => {
  await up()
  assert.deepEqual((await (await fetch(base + '/api/searches')).json()).map(s => [s.slug, s.mode, s.listings]), [['paul-bert', 'stream-estate', 0]])
  const s = await (await fetch(base + '/api/s/paul-bert')).json()
  assert.deepEqual([s.search.slug, s.listings.length], ['paul-bert', 0])
  const state = await (await fetch(base + '/api/state')).text()
  assert.equal(JSON.parse(state).stream_estate, true)
  assert.equal(JSON.parse(state).test_api, api.url, "the dashboard says it is the tests' fake API")
  assert.ok(!state.includes('test-key'), 'the key never reaches the browser')
  assert.equal((await fetch(base + '/api/s/nope')).status, 404)
})

test("the server's watch at its start: a new DPE, audit and permit are news, the listings to fetch a count; read one by one or all; alerts and settings", async () => {
  let s
  for (let i = 0; i < 50 && !(s = await (await fetch(base + '/api/s/paul-bert')).json()).feed.items.length; i++) await new Promise(ok => setTimeout(ok, 100))
  // the flat's DPE in the zone (the house is already known, the third one is outside the 500 m), the zone's audit and
  // permit (Lyon's other one is in the 9e); the API's count apart
  assert.deepEqual(s.feed.items.map(n => [n.kind, n[n.kind].number]), [['dpe', '2669E0000001A'], ['audit', 'A26690000001A'], ['permit', 'PD06912326V0001']])
  assert.equal(s.feed.stream.total, 1)
  assert.deepEqual(s.area.dpe_recent.map(d => d.number), ['2669E0000001A', '2669E0000002B'])
  assert.deepEqual([s.area.audit_recent.length, s.area.permit_recent.length], [1, 1])
  assert.equal(s.unread, 3)
  // alerts turned off: their news no longer count; a bad alert is refused
  assert.equal((await post('/api/s/paul-bert/alerts', { off: ['dpe', 'audit', 'permit'] })).status, 200)
  assert.equal((await (await fetch(base + '/api/s/paul-bert/version')).json()).unread, 0)
  assert.deepEqual((await (await fetch(base + '/api/s/paul-bert')).json()).alerts, { off: ['dpe', 'audit', 'permit'], custom: [] })
  assert.equal((await post('/api/s/paul-bert/alerts', { custom: [{ id: 'a', name: 'x', event: 'dpe', conditions: [{ field: 'energy', op: 'gte', value: 'Z' }] }] })).status, 400)
  assert.equal((await post('/api/s/paul-bert/alerts', {})).status, 200)
  // read one by one (its key), then all
  const key = `dpe-${s.feed.items[0].date}-2669E0000001A`
  assert.equal((await post('/api/s/paul-bert/feed/read', { keys: [key] })).status, 200)
  assert.equal((await (await fetch(base + '/api/s/paul-bert/version')).json()).unread, 2, 'the audit and the permit')
  assert.equal((await post('/api/s/paul-bert/feed/read', {})).status, 200)
  assert.equal((await (await fetch(base + '/api/s/paul-bert/version')).json()).unread, 0)
  // the settings: checked, then the API off for every search
  assert.equal((await post('/api/settings', { watch_minutes: 17 })).status, 400)
  assert.equal((await post('/api/settings', { quiet: ['22:00', '8h'] })).status, 400)
  const st = await (await post('/api/settings', { watch_minutes: 30, api: false, quiet: ['22:00', '08:00'] })).json()
  assert.deepEqual([st.watch_minutes, st.api, st.quiet, st.auto_fetch], [30, false, ['22:00', '08:00'], false])
  const state = await (await fetch(base + '/api/state')).json()
  assert.deepEqual([state.stream_estate, state.has_key, !!state.watch.next], [false, true, true])
  assert.equal((await post('/api/settings', { watch_minutes: 360, api: true })).status, 200)
  // paused: no next watch, its period kept; resumed: the next one is back
  let w = (await (await post('/api/settings', { watch_paused: true })).json())
  assert.deepEqual([w.watch_paused, w.watch_minutes], [true, 360])
  w = (await (await fetch(base + '/api/state')).json()).watch
  assert.deepEqual([w.paused, w.next], [true, null])
  await post('/api/settings', { watch_paused: false })
  w = (await (await fetch(base + '/api/state')).json()).watch
  assert.ok(!w.paused && w.next, JSON.stringify(w))
  // the watch's free count is not logged
  assert.ok(!fs.existsSync(path.join(home, '.cache/api-usage.json')))
})

test('a paid action from the dashboard: the estimate first, then the run with the spend the user accepted', async () => {
  let r = await (await post('/api/run', { cmd: 'fetch', slug: 'paul-bert', estimate: true })).json()
  assert.deepEqual([r.code, r.estimate.credits, r.estimate.eur], [0, 1, 0.01])
  r = await (await post('/api/run', { cmd: 'fetch', slug: 'paul-bert' })).json()
  assert.equal(r.code, 2)
  r = await (await post('/api/run', { cmd: 'fetch', slug: 'paul-bert', args: { spend: 1 } })).json()
  assert.equal(r.code, 0, r.err)
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'listings.json'), 'utf8')).length, 1)
  assert.equal((await post('/api/run', { cmd: 'doctor' })).status, 400)
  assert.equal((await post('/api/run', { cmd: 'fetch', slug: '../etc' })).status, 400)
})

test("the user's status and notes, the last visit, the profile", async () => {
  let r = await post(`/api/s/paul-bert/listings/${property.uuid}`, { my_status: 'to_visit', notes: 'Visite samedi' })
  assert.equal(r.status, 200)
  assert.deepEqual(Object.values((({ my_status, notes }) => ({ my_status, notes }))(await r.json())), ['to_visit', 'Visite samedi'])
  assert.equal((await post(`/api/s/paul-bert/listings/${property.uuid}`, { my_status: 'bought' })).status, 400)
  // a star, apart from the status; anything but a boolean leaves it as it is
  assert.equal((await (await post(`/api/s/paul-bert/listings/${property.uuid}`, { favorite: true })).json()).favorite, true)
  assert.equal((await (await post(`/api/s/paul-bert/listings/${property.uuid}`, { favorite: 'yes' })).json()).favorite, true)
  const fav = await (await post(`/api/s/paul-bert/listings/${property.uuid}`, { favorite: false })).json()
  assert.deepEqual([fav.favorite, fav.my_status], [false, 'to_visit'])
  // free labels: trimmed, without doubles or blanks, 40 characters and 20 labels at most; anything but strings refused
  const tagged = await (await post(`/api/s/paul-bert/listings/${property.uuid}`, { labels: [' coup de cœur ', 'coup de cœur', '', 'x'.repeat(50), ...Array.from({ length: 30 }, (_, i) => `l${i}`)] })).json()
  assert.deepEqual([tagged.labels.length, tagged.labels[0], tagged.labels[1].length, tagged.my_status], [20, 'coup de cœur', 40, 'to_visit'])
  assert.equal((await post(`/api/s/paul-bert/listings/${property.uuid}`, { labels: 'coup de cœur' })).status, 400)
  assert.equal((await post(`/api/s/paul-bert/listings/${property.uuid}`, { labels: [1] })).status, 400)
  assert.deepEqual((await (await post(`/api/s/paul-bert/listings/${property.uuid}`, { labels: ['rdc'] })).json()).labels, ['rdc'])
  assert.equal((await post('/api/s/paul-bert/listings/nope', { notes: 'x' })).status, 404)
  // a contact corrected by hand: blanks cleared, kept by hand, the messages to its old name follow it
  const f = path.join(dir, 'listings.json'), ls = JSON.parse(fs.readFileSync(f, 'utf8')), old = ls[0].publishers[0].name
  ls[0].messages = [{ id: 'm-c', from: 'them', to: old, text: 'x' }, { id: 'm-d', from: 'me', to: 'Quelqu’un', text: 'y' }]
  fs.writeFileSync(f, JSON.stringify(ls))
  const fixed = await (await post(`/api/s/paul-bert/listings/${property.uuid}`, { contact: { index: 0, name: ' Claire Martin ', phone: '06 00 00 00 00', email: ' ' } })).json()
  assert.deepEqual([fixed.publishers[0].name, fixed.publishers[0].phone, fixed.publishers[0].email, fixed.publishers[0].by], ['Claire Martin', '06 00 00 00 00', null, 'hand'])
  assert.deepEqual(fixed.messages.map(m => m.to), ['Claire Martin', 'Quelqu’un'])
  assert.equal((await post(`/api/s/paul-bert/listings/${property.uuid}`, { contact: { index: 5, name: 'x' } })).status, 404)
  // several people in one conversation: one added with a role, a message to both, one received from one of them
  const say = body => post(`/api/s/paul-bert/listings/${property.uuid}`, body), n = fixed.publishers.length
  let c = await (await say({ contact: { name: ' Paul Martin ', role: 'frère de Claire', email: 'paul@example.org' } })).json()
  assert.deepEqual([c.publishers.length, c.publishers[n].name, c.publishers[n].role, c.publishers[n].by], [n + 1, 'Paul Martin', 'frère de Claire', 'added'])
  assert.equal((await say({ contact: { name: 'Paul Martin' } })).status, 400)
  assert.equal((await say({ contact: { name: ' ' } })).status, 400)
  assert.equal((await say({ contact: { index: n, name: '' } })).status, 400)
  c = await (await say({ message: { add: { from: 'me', to: ['Claire Martin', 'Paul Martin'], text: 'Bonjour à vous deux.' } } })).json()
  assert.deepEqual(c.messages.at(-1).to, ['Claire Martin', 'Paul Martin'])
  assert.equal((await say({ message: { add: { from: 'them', to: ['Claire Martin', 'Paul Martin'], text: 'x' } } })).status, 400)
  c = await (await say({ message: { add: { from: 'them', to: 'Paul Martin', text: 'Bien reçu.' } } })).json()
  assert.equal(c.messages.at(-1).to, 'Paul Martin')
  // renamed: every message follows, an added person stays one; taken off: their messages stay
  c = await (await say({ contact: { index: n, name: 'Paul Durand', role: 'frère de Claire', phone: '', email: '' } })).json()
  assert.deepEqual([c.messages.at(-2).to, c.messages.at(-1).to, c.publishers[n].by], [['Claire Martin', 'Paul Durand'], 'Paul Durand', 'added'])
  assert.equal((await say({ contact: { index: 0, delete: true } })).status, 400)
  c = await (await say({ contact: { index: n, delete: true } })).json()
  assert.deepEqual([c.publishers.length, c.messages.at(-1).to], [n, 'Paul Durand'])
  assert.equal((await (await post('/api/s/paul-bert/visit', {})).json()).last_visit, null)
  assert.ok((await (await post('/api/s/paul-bert/visit', {})).json()).last_visit)
  const p = await (await post('/api/profile', { rate: 3.1, down_payment: '50000', places: 'nope', weights: { price: 9, energy: '1', nope: 2 } })).json()
  assert.deepEqual([p.rate, p.down_payment, p.places, p.weights.price, p.weights.energy, p.weights.nope], [3.1, 50000, [], 3, 1, undefined])
  // the buyer of a first contact: its known texts kept, trimmed, the others dropped; the numbers left as they were
  const b = await (await post('/api/profile', { buyer: { name: ' Pierre Martin ', phone: '06 00 00 00 00', email: ' ', project: 5, nope: 'x', financing: 'a'.repeat(300) } })).json()
  assert.deepEqual([b.buyer, b.rate], [{ financing: 'a'.repeat(200), name: 'Pierre Martin', phone: '06 00 00 00 00' }, 3.1])
})

test('a message marked sent: an offer puts the listing in "Offre faite"', async () => {
  const f = path.join(dir, 'listings.json'), ls = JSON.parse(fs.readFileSync(f, 'utf8'))
  ls[0].messages = [{ id: 'm-1', kind: 'offer', amount: 250000, text: 'x', sent_at: null }]
  ls[0].my_status = 'to_visit'
  fs.writeFileSync(f, JSON.stringify(ls))
  const l = await (await post(`/api/s/paul-bert/listings/${property.uuid}`, { message: { id: 'm-1', sent: true } })).json()
  assert.ok(l.messages[0].sent_at)
  assert.equal(l.my_status, 'offer')
  assert.equal((await post(`/api/s/paul-bert/listings/${property.uuid}`, { message: { id: 'nope', sent: true } })).status, 404)
  // the user adds the agency's reply, then deletes it; a bad one is refused
  const msg = (body) => post(`/api/s/paul-bert/listings/${property.uuid}`, { message: body })
  let c = await (await msg({ add: { from: 'them', channel: 'email', text: 'Le vendeur accepte 255 000 €.' } })).json()
  const got = c.messages.at(-1)
  assert.deepEqual([got.from, got.channel, got.sent_at, got.text], ['them', 'email', null, 'Le vendeur accepte 255 000 €.'])
  assert.equal((await msg({ add: { from: 'nobody', text: 'x' } })).status, 400)
  assert.equal((await msg({ add: { from: 'them', text: '  ' } })).status, 400)
  c = await (await msg({ id: got.id, delete: true })).json()
  assert.ok(!c.messages.some(x => x.id === got.id))
})

test("a message's documents: written in the search, served, refused when not a document, deleted with it", async () => {
  const msg = body => post(`/api/s/paul-bert/listings/${property.uuid}`, { message: body })
  const pdf = Buffer.from('%PDF-1.4 PV AG 2025'), b64 = pdf.toString('base64')
  // documents make the text optional; a folder in the name is dropped
  const c = await (await msg({ add: { from: 'them', channel: 'email', text: '', documents: [{ name: '../../PV AG 2025.pdf', data: b64 }, { name: 'dpe.PNG', data: b64 }] } })).json()
  const m = c.messages.at(-1), [d] = m.documents
  assert.deepEqual([m.text, m.documents.length, d.name, d.size, d.file], ['', 2, 'PV AG 2025.pdf', pdf.length, `documents/${property.uuid}/${d.id}-PV AG 2025.pdf`])
  assert.deepEqual(fs.readFileSync(path.join(dir, d.file)), pdf)
  const r = await fetch(`${base}/api/s/paul-bert/documents/${property.uuid}/${encodeURIComponent(`${d.id}-${d.name}`)}`)
  assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('x-content-type-options'), r.headers.get('content-disposition')], [200, 'application/pdf', 'nosniff', "inline; filename*=UTF-8''PV%20AG%202025.pdf"])
  // a page, a script or an empty file is no document, and nothing is written; a path out of documents/ is not served
  const before = c.messages.length
  for (const documents of [[{ name: 'x.html', data: b64 }], [{ name: 'x.svg', data: b64 }], [{ name: 'x.pdf', data: '' }], Array.from({ length: 21 }, () => ({ name: 'x.pdf', data: b64 }))])
    assert.equal((await msg({ add: { from: 'them', text: 'x', documents } })).status, 400)
  assert.equal((await msg({ add: { from: 'them', text: '' } })).status, 400)
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'listings.json'), 'utf8'))[0].messages.length, before)
  assert.equal(fs.readdirSync(path.join(dir, 'documents', property.uuid)).length, 2)
  assert.equal((await fetch(`${base}/api/s/paul-bert/documents/${property.uuid}/..%2F..%2Fsearch.json`)).status, 404)
  // its type: from its name, or the one the user chose; another one later; a bad one refused
  assert.deepEqual(m.documents.map(x => x.type), ['minutes', 'dpe'])
  const typed = (await (await msg({ add: { from: 'me', text: 'x', sent: true, documents: [{ name: 'scan.pdf', data: b64, type: 'tax' }] } })).json()).messages.at(-1)
  assert.equal(typed.documents[0].type, 'tax')
  assert.equal((await msg({ add: { from: 'them', text: 'x', documents: [{ name: 'scan.pdf', data: b64, type: 'nope' }] } })).status, 400)
  const retyped = (await (await msg({ id: typed.id, document: { id: typed.documents[0].id, type: 'deed' } })).json()).messages.find(x => x.id === typed.id)
  assert.deepEqual([retyped.documents[0].type, !!retyped.sent_at], ['deed', true], 'a type changed leaves the message sent')
  assert.equal((await msg({ id: typed.id, document: { id: typed.documents[0].id, type: 'nope' } })).status, 400)
  assert.equal((await msg({ id: typed.id, document: { id: 'd-nope', type: 'tax' } })).status, 404)
  await msg({ id: typed.id, delete: true })
  // deleted with its message
  await msg({ id: m.id, delete: true })
  assert.deepEqual(fs.readdirSync(path.join(dir, 'documents', property.uuid)), [])
})

test("a listing's own page: the dashboard's page, its files found from there", async () => {
  const page = await fetch(`${base}/paul-bert/annonce/${property.uuid}`)
  assert.match(await page.text(), /<div id="root">/)
  const js = (await fetch(`${base}/paul-bert/`).then(r => r.text())).match(/assets\/index-[\w-]+\.js/)[0]
  // its URL with a slash at the end, or without (the files then hang off /annonce/)
  for (const at of [`annonce/${property.uuid}/`, 'annonce/']) {
    const r = await fetch(`${base}/paul-bert/${at}${js}`)
    assert.deepEqual([r.status, r.headers.get('content-type')], [200, 'text/javascript'], at)
  }
})

test('a listing the user typed: added free with its building data; refused without a price, with a bad link or type, when its link is known', async () => {
  const add = body => post('/api/s/paul-bert/listings', body)
  assert.equal((await add({ area: 50 })).status, 400)
  assert.equal((await add({ price: 250000, area: 50, url: 'javascript:alert(1)' })).status, 400)
  assert.equal((await add({ price: 250000, area: 50, type: 'toString' })).status, 400)
  const r = await add({ type: 'flat', price: 250000, area: 50, rooms: 2, dpe: 'D', point: [4.8455, 45.756], url: 'https://www.example.com/annonce-1' })
  assert.equal(r.status, 200)
  const l = await r.json()
  assert.deepEqual([l.id.slice(0, 2), l.source, l.price_per_m2, l.building.risks.natural[0].key], ['m-', 'manual', 5000, 'seisme'])
  const again = await add({ price: 240000, area: 50, url: 'https://www.example.com/annonce-1?utm_source=x' })
  assert.deepEqual([again.status, (await again.json()).id], [409, l.id])
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'listings.json'), 'utf8')).length, 2)
})

test('the version follows the files; a search is deleted, not one with an alert', async () => {
  const v = (await (await fetch(base + '/api/s/paul-bert/version')).json()).version
  assert.equal((await (await fetch(base + '/api/s/paul-bert')).json()).version, v)
  fs.utimesSync(path.join(dir, 'listings.json'), new Date(), new Date(Date.now() + 5000))
  assert.ok((await (await fetch(base + '/api/s/paul-bert/version')).json()).version > v)
  const gone = path.join(home, 'to-delete'), del = slug => fetch(`${base}/api/s/${slug}`, { method: 'DELETE' })
  fs.cpSync(dir, gone, { recursive: true })
  const f = path.join(gone, 'search.json'), s = JSON.parse(fs.readFileSync(f, 'utf8'))
  fs.writeFileSync(f, JSON.stringify({ ...s, alert: { searches: [{ id: 's-1', type: 'flat' }] } }))
  assert.equal((await del('to-delete')).status, 409)
  fs.writeFileSync(f, JSON.stringify({ ...s, alert: null }))
  assert.equal((await del('to-delete')).status, 200)
  assert.ok(!fs.existsSync(gone))
  assert.equal((await del('to-delete')).status, 404)
  assert.equal((await fetch(`${base}/api/s/paul-bert`, { method: 'DELETE', headers: { Origin: 'https://evil.example' } })).status, 403)
})

test('a zone drawn on the map: kept as a draft for the agent, closed and rounded; the search does not change', async () => {
  const v = (await (await fetch(base + '/api/s/paul-bert/version')).json()).version
  for (const geometry of [null, { type: 'Point', coordinates: [4.85, 45.75] }, { type: 'Polygon', coordinates: [[[4.85, 45.75], [4.86, 45.75]]] }, { type: 'Polygon', coordinates: [[[4.85, 45.75], [4.86, 'x'], [4.86, 45.76]]] }, { type: 'Polygon', coordinates: [Array.from({ length: 61 }, (_, i) => [4.85 + i / 1e5, 45.75 + (i % 2) / 1e4])] }])
    assert.equal((await post('/api/s/paul-bert/zone', { geometry })).status, 400, JSON.stringify(geometry).slice(0, 80))
  const r = await post('/api/s/paul-bert/zone', { geometry: { type: 'Polygon', coordinates: [[[4.85, 45.75], [4.86, 45.75], [4.8600004, 45.7600004]]] } })
  assert.equal(r.status, 200)
  const draft = JSON.parse(fs.readFileSync(path.join(dir, 'zone-draft.json'), 'utf8'))
  assert.deepEqual(draft.geometry, { type: 'Polygon', coordinates: [[[4.85, 45.75], [4.86, 45.75], [4.86, 45.76], [4.85, 45.75]]] })
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'search.json'), 'utf8')).zone.how, 'radius')
  assert.equal((await (await fetch(base + '/api/s/paul-bert/version')).json()).version, v, 'no « Recharger » bar for a draft')
  // 60 corners: the most the map's editor and Stream Estate take
  const sixty = Array.from({ length: 60 }, (_, i) => [+(4.85 + 0.01 * Math.cos(i / 9.55)).toFixed(6), +(45.75 + 0.01 * Math.sin(i / 9.55)).toFixed(6)])
  assert.equal((await post('/api/s/paul-bert/zone', { geometry: { type: 'Polygon', coordinates: [sixty] } })).status, 200)
  fs.rmSync(path.join(dir, 'zone-draft.json'))
})

test('the odds of a box of the map: refused without a box, or too wide for the map to load', async () => {
  for (const q of ['', '?bbox=4.8,45.7', '?bbox=4.9,45.7,4.8,45.8']) assert.equal((await fetch(base + '/api/odds' + q)).status, 400)
  assert.deepEqual(await (await fetch(base + '/api/odds?bbox=4.5,45.5,5,45.9')).json(), { error: 'zoom' })
})

test("a parcel of the « Cadastre » tab: refused without an IDU, everything the open data says of it, by its IDU or a point; unknown to IGN a 404; the parcels sold", async () => {
  for (const q of ['', '?idu=69383DN68', '?idu=69383000DN006']) assert.equal((await fetch(base + '/api/cadastre' + q)).status, 400)
  // the cache as API Carto and geo-DVF left it: one parcel, one mutation in 2024, none another year
  const cache = (rel, v) => { fs.mkdirSync(path.dirname(path.join(home, '.cache', rel)), { recursive: true }); fs.writeFileSync(path.join(home, '.cache', rel), JSON.stringify(v)) }
  const parcel = { idu: '69383000DN0068', commune: 'Lyon', insee: '69383', arrondissement: '383', prefix: '000', section: 'DN', number: '0068', sheet: 1, area: 990, geometry: { type: 'Polygon', coordinates: [] } }
  cache('cadastre/69383000DN0068.json', parcel)
  cache('cadastre/69383000DN9999.json', null)
  const y = new Date().getFullYear(), sale = { id: '2024-826626', date: '2024-01-19', nature: 'Vente', price: 150000, parcels: ['69383000DN0068'], locals: [{ type: 'flat', area: 48, rooms: 2 }], land: null, address: '308 RUE PAUL BERT' }
  for (let k = y - 6; k <= y; k++) cache(`dvf/parcels-69383-${k}.json`, k === 2024 ? { '69383000DN0068': [sale] } : null)
  // its urban plan (GPU), its building (BDNB) with its address's DPE, the legal person's category, its condominium
  const urbanism = { document: { kind: 'PLUi', name: 'PLUI GRAND LYON LA METROPOLE', id: '4f3ddc27', file: 'x' }, rnu: false, zones: [{ label: 'URm1', name: 'Zone mixte', kind: 'U', date: '20260326' }], prescriptions: [], infos: [], easements: [] }
  cache('gpu/69383000DN0068.json', urbanism)
  const building = { id: 'bdnb-bg-1', address: '308 Rue Paul Bert 69003 Lyon', use: 'Résidentiel collectif', year: 1988, levels: 6, height: 16, homes: 31, footprint: 508, walls: 'BETON', roof: null, heating: null, dpe: 'C', dpe_classes: { C: 10 }, clay: 'Moyen', monument: false, copro: 'AB2859320' }
  cache('bdnb/69383000DN0068.json', [{ ...building, bans: ['69383_5245_00308'], sirens: ['440869154'] }])
  cache('ademe/69383_5245_00308.json', [{ numero_dpe: '2569E3425125K', date_etablissement_dpe: '2025-10-30', etiquette_dpe: 'C', etiquette_ges: 'A', surface_habitable_logement: 82.8, numero_etage_appartement: 3, adresse_ban: '308 Rue Paul Bert 69003 Lyon' }])
  cache('ademe/audits-ban-69383_5245_00308.json', [])
  cache('siren/440869154.json', 'sci')
  const copro = { number: 'AB2859320', name: 'LE SAINT EUSEBE', lots: 64, dwellings: 30, parking: 0 }
  cache('rnic/n-AB2859320.json', copro)
  cache('cadastre/at-4.873000,45.756000.json', '69383000DN0068')
  const all = {
    idu: '69383000DN0068', parcel, dvf: { sales: [sale], years: ['2024'], alsace_moselle: false }, urbanism, buildings: [building], owners: { sci: 1 }, copro, risks: null, failed: [], middle: null, audits: [],
    // the permit of 14 rue Paul Bert is on DN 68 by its reference (Sitadel), Lyon 5e's is not
    permits: [JSON.parse(fs.readFileSync(path.join(home, '.cache/sitadel/permits-v2-69123.json'), 'utf8'))[0]],
    dpe: [{ number: '2569E3425125K', date: '2025-10-30', energy: 'C', ghg: 'A', area: 82.8, floor: 3, address: '308 Rue Paul Bert 69003 Lyon' }],
  }
  assert.deepEqual(await (await fetch(base + '/api/cadastre?idu=69383000dn0068')).json(), all)
  assert.deepEqual(await (await fetch(base + '/api/cadastre?point=4.873,45.756')).json(), all)
  assert.equal((await fetch(base + '/api/cadastre?idu=69383000DN9999')).status, 404)
  assert.equal((await fetch(base + '/api/cadastre/sold?insee=6938')).status, 400)
  assert.deepEqual(await (await fetch(base + '/api/cadastre/sold?insee=69383')).json(), { '69383000DN0068': { date: '2024-01-19', price: 150000, kind: 'flat', count: 1 } })
})

test("a commune's recent DPE for the « Cadastre » map: refused without a commune, the cache the maps and the watch share", async () => {
  assert.equal((await fetch(base + '/api/dpe?insee=Lyon')).status, 400)
  assert.deepEqual((await (await fetch(base + '/api/dpe?insee=69383')).json()).map(d => d.number), ['2669E0000001A'])
})

test('nothing from a foreign site', async () => {
  assert.equal((await post('/api/profile', { rate: 9 }, { Origin: 'https://evil.example' })).status, 403)
  // DNS rebinding: a page of another host name that resolves here (fetch cannot set Host, http can)
  const status = await new Promise(ok => http.get({ host: '127.0.0.1', port, path: '/api/state', headers: { Host: 'evil.example' } }, r => { r.resume(); ok(r.statusCode) }))
  assert.equal(status, 403)
})
