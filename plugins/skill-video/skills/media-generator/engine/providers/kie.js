// Kie.ai: one key for the image, video and speech models of many labs, billed in credits (1 credit = $0.005, its
// published rate: costs are kept in USD, as its price API gives them, the credits said beside). Every generation is a
// task (createTask, then recordInfo); its files reach Kie by its own upload, free and kept 24 h: no tunnel.
// $KIE_API_KEY (the plugin's secret); $KIE_BASE, $KIE_UPLOAD_BASE, $KIE_DOCS for the tests' fake server
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { imageTokens, inputTokens } from '../lib/cost.js'
import { retry429, windowed } from '../lib/limit.js'
import { OPTIONS, palette, resolveOptions, SKIP } from '../lib/options.js'
import { voiceInfo } from '../lib/voices.js'

const base = () => (process.env.KIE_BASE ?? 'https://api.kie.ai').replace(/\/$/, '')
const uploads = () => (process.env.KIE_UPLOAD_BASE ?? 'https://kieai.redpandaai.co').replace(/\/$/, '')
const docs = () => (process.env.KIE_DOCS ?? 'https://docs.kie.ai').replace(/\/$/, '')
const USD = 0.005
const POLL = () => +(process.env.MEDIA_GENERATOR_POLL ?? 4000)
const RETRY = () => +(process.env.MEDIA_GENERATOR_RETRY ?? 10e3)
const sleep = ms => new Promise(ok => setTimeout(ok, ms))

// Kie answers HTTP 200 with its own code in the body
const WHY = { 401: 'the key is refused', 402: 'not enough credits on Kie', 422: 'refused', 429: 'rate limited: 20 new generations per 10 s, tried 5 times', 455: 'Kie is under maintenance', 501: 'the generation failed', 505: 'this feature is off' }
async function call(url, init = {}, key = process.env.KIE_API_KEY) {
  if (!key) throw Object.assign(new Error('no Kie key: /plugin configure skill-video@pabrisson, or KIE_API_KEY'), { status: 401 })
  const r = await fetch(url, { ...init, headers: { authorization: `Bearer ${key}`, ...(typeof init.body === 'string' ? { 'content-type': 'application/json' } : {}), ...init.headers } })
  const text = await r.text()
  let j = null
  try { j = JSON.parse(text) } catch { /* an HTML error page */ }
  const code = j?.code ?? r.status
  if (!r.ok || code !== 200) throw Object.assign(new Error(`Kie ${new URL(url).pathname}: ${code}${WHY[code] ? ` (${WHY[code]})` : ''} ${j?.msg ?? text.slice(0, 200)}`.trim()), { status: code })
  return j
}
// a read waits out a 429 too; a new generation takes a place in the account's window first
const get = route => retry429(() => call(base() + route), { wait: RETRY() })
const slot = windowed(+(process.env.KIE_RATE ?? 20), +(process.env.KIE_RATE_MS ?? 10e3))
const waiting = progress => () => progress?.('waiting for Kie\'s rate limit (20 new generations per 10 s)…')
// a new task, in the account's window: its answer (a synchronous one's result is in it), or its id
const submit = (model, input, progress) => retry429(async () => {
  await slot(waiting(progress))
  return (await call(`${base()}/api/v1/jobs/createTask`, { method: 'POST', body: JSON.stringify({ model, input }) })).data
}, { wait: RETRY(), onWait: waiting(progress) })
const create = async (model, input, progress) => (await submit(model, input, progress)).taskId

// a local file or a data: URL becomes a URL Kie fetches
const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4' }
async function upload(src) {
  if (/^https?:/.test(src)) return src
  if (src.startsWith('data:')) {
    const j = await retry429(() => call(`${uploads()}/api/file-base64-upload`, { method: 'POST', body: JSON.stringify({ base64Data: src, uploadPath: 'media-generator' }) }), { wait: RETRY() })
    return j.data.downloadUrl
  }
  const form = () => {
    const f = new FormData()
    f.append('file', new Blob([fs.readFileSync(src)], { type: TYPES[path.extname(src).toLowerCase()] ?? 'application/octet-stream' }), path.basename(src))
    f.append('uploadPath', 'media-generator')
    return f
  }
  return (await retry429(() => call(`${uploads()}/api/file-stream-upload`, { method: 'POST', body: form() }), { wait: RETRY() })).data.downloadUrl
}

// ---------- the models: a list kept by hand next to this file, plus the ones Kie adds (its catalog) ----------

const list = () => JSON.parse(fs.readFileSync(process.env.MEDIA_GENERATOR_KIE_MODELS ?? new URL('./kie-models.json', import.meta.url), 'utf8'))
// the catalog's models' prices: Kie's price rows name no model, each matched by hand
export const CATALOG_PRICES = JSON.parse(fs.readFileSync(new URL('./kie-catalog-prices.json', import.meta.url), 'utf8'))
const CACHE = name => path.join(process.env.MEDIA_GENERATOR_KIE_CACHE ?? path.join(os.homedir(), '.cache/media-generator'), `kie-${name}.json`)
const readCache = name => { try { return JSON.parse(fs.readFileSync(CACHE(name), 'utf8')) } catch { return null } }
const writeCache = (name, v) => { fs.mkdirSync(path.dirname(CACHE(name)), { recursive: true }); fs.writeFileSync(CACHE(name), JSON.stringify(v, null, 1)); return v }
const DAY = 864e5

// the price list, by its rows' words (« bytedance/seedance-2-5, 720p no video »): public, no key, 100 rows a page
async function fetchPrices() {
  const rows = {}
  for (let page = 1, pages = 1; page <= pages; page++) {
    const r = await fetch(`${base()}/client/v1/model-pricing/page`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pageNum: page, pageSize: 100, modelDescription: '', interfaceType: '' }), signal: AbortSignal.timeout(15e3) })
    const j = await r.json()
    if (j.code !== 200) throw new Error(`Kie's prices: ${j.code} ${j.msg}`)
    pages = j.data.pages
    for (const x of j.data.records) if (x.interfaceType !== 'chat') rows[x.modelDescription] = { credits: +x.creditPrice, usd: +x.usdPrice, unit: x.creditUnit }
  }
  return { at: new Date().toISOString(), rows }
}

// one docs page's request: its model names, its kind and its input's properties (type, enum, maxItems, required),
// read by indentation: some pages are not strict YAML (Kling 3.0's, 2026-10-31)
export function readSpec(text) {
  const lines = text.split('\n'), props = {}, required = []
  // its kind and lab from its tag (« docs/en/Market/Video Models/Kling »), its name from its title
  const tag = /Market\/(Image|Video|Music|Audio)\s+Models\/([^\n]+)/i.exec(text), kind = tag?.[1]?.toLowerCase(), lab = tag?.[2]?.trim()
  const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim()
  // a model Kie no longer runs (its page says so: 410, not charged)
  const gone = /No longer available|Discontinued/.test(text)
  const indent = l => l.length - l.trimStart().length
  // the items of the first « enum: » under line i, within its block
  const enumUnder = i => {
    const out = []
    let e = -1
    for (let j = i + 1; j < lines.length && (!lines[j].trim() || indent(lines[j]) > indent(lines[i])); j++) {
      if (/^\s+enum:\s*$/.test(lines[j])) { if (e >= 0) break; e = indent(lines[j]); continue }
      if (e < 0) continue
      const m = /^(\s+)-\s+'?([^'\s]+)'?\s*$/.exec(lines[j])
      if (m && m[1].length >= e) out.push(m[2])
      else if (lines[j].trim() && indent(lines[j]) <= e) break
    }
    return out
  }
  const i = lines.findIndex(l => /^\s+model:\s*$/.test(l))
  if (i < 0) return null
  const models = enumUnder(i)
  // the input beside the model, before or after it (Nano Banana Pro's page put it first, 2026-10-31)
  const at = lines.findIndex(l => /^\s+input:\s*$/.test(l) && indent(l) === indent(lines[i]))
  if (at < 0) return { kind, lab, title, models, props, required, gone }
  const pi = lines.findIndex((l, j) => j > at && /^\s+properties:\s*$/.test(l)), d = indent(lines[pi]) + 2
  for (let j = pi + 1; j < lines.length; j++) {
    const l = lines[j], n = indent(l)
    if (!l.trim()) continue
    if (n < d) {
      // the input's required keys, then its end
      if (n === d - 2 && /^\s+required:\s*$/.test(l)) for (let k = j + 1; /^\s+-\s+\w/.test(lines[k] ?? ''); k++) required.push(lines[k].trim().slice(2).trim())
      if (n <= indent(lines[at])) break
      continue
    }
    // a key YAML would read as a boolean comes quoted ('n':)
    if (n !== d || !/^\s+'?[\w-]+'?:\s*$/.test(l)) continue
    const key = l.trim().slice(0, -1).replace(/^'|'$/g, ''), own = k => new RegExp(`^\\s{${d + 2}}${k}:\\s*(.+)$`)
    const block = []
    for (let k = j + 1; k < lines.length && (!lines[k].trim() || indent(lines[k]) > d); k++) block.push(lines[k])
    const val = k => block.map(b => own(k).exec(b)?.[1]).find(Boolean)?.replace(/^'|'$/g, '')
    props[key] = { type: val('type'), maxItems: val('maxItems'), default: val('default'), enum: enumUnder(j) }
  }
  return { kind, lab, title, models, props, required, gone }
}

// a catalog model in the hand list's shape, from its page: its known inputs named for the engine; null when one it
// requires has no engine name (« not wired »)
const KNOWN = { prompt: 'prompt', image_urls: 'images', input_urls: 'images', image_input: 'images', reference_image_urls: 'images', image_url: 'images', input_image: 'images', image: 'images',
  first_frame_url: 'first_frame', last_frame_url: 'last_frame', end_image_url: 'last_frame', tail_image_url: 'last_frame', video_url: 'video', video_urls: 'video', reference_video_urls: 'video', audio_url: 'audio', reference_audio_urls: 'audio',
  resolution: 'resolution', aspect_ratio: 'aspect_ratio', duration: 'duration', generate_audio: 'sound', sound: 'sound', seed: 'seed', num_images: 'n', text: 'text', voice: 'voice', upscale_factor: 'factor', background: 'background' }
const RES = ['360p', '480p', '512p', '540p', '720p', '768p', '1080p', '1440p', '1K', '1.5K', '2K', '3K', '4K', '8K']
const ratio = r => r.split(':').reduce((a, b) => a / b)
// a title without its lab in front (« Grok Imagine Image 2.0 » → « Image 2.0 »), unless a version follows it (« Qwen 2.1 »)
const esc = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const shorten = (title, lab) => {
  for (const l of [lab, lab.split(' ')[0]]) {
    const rest = title.replace(new RegExp(`^${esc(l)}\\s+`, 'i'), '')
    if (rest !== title) return /^\d/.test(rest) ? title : rest.replace(/^[-–:]\s*/, '')
  }
  return title
}
// a catalog model's other inputs as its options, each by its docs' schema (no hand list says more): a choice of its
// values (a select: no icon is known for them), a switch, a number in its range, words; one of the registry keeps its
// label (Avoid, File format…). A file, a mask, an id or a list it takes stays out, said in its skip
const human = k => k.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase())
const NOT_AN_OPTION = /(_urls?|_ids?|_list|^task_id|mask|bbox|^index$|^audio$)/
function catalogOptions(p, fields) {
  const sent = new Set(Object.values(fields).map(f => f.replace(/\[\]$/, ''))), options = [], skip = {}
  for (const [k, v] of Object.entries(p)) {
    if (sent.has(k) || SKIP[k] || /^(required|properties|x-apidog.*)$/.test(k) || /^0[0-9A-Z]{25}$/.test(k)) continue
    if (NOT_AN_OPTION.test(k) || v.type === 'array' || v.type === 'object') { skip[k] = 'a file, a mask, an id or a list: not sent for a model of the catalog'; continue }
    const base = OPTIONS[k], hint = String(v.description ?? '').trim().slice(0, 120) || base?.hint
    const def = v.type === 'boolean' ? String(v.default) === 'true' : ['number', 'integer'].includes(v.type) && v.default != null && v.default !== '' ? +v.default : v.default
    const own = v.enum?.length
      ? { type: base?.type === 'choice' ? 'choice' : 'select', values: v.enum, default: v.enum.includes(def) ? def : v.enum[0] }
      : v.type === 'boolean' ? { type: 'switch', default: def }
        // its own range or none (null: never the registry's slider range, another model's)
        : ['number', 'integer'].includes(v.type) ? { type: 'number', min: v.minimum != null ? +v.minimum : null, max: v.maximum != null ? +v.maximum : null, step: v.type === 'integer' ? 1 : null, default: Number.isFinite(def) ? def : null }
          : { type: 'text' }
    options.push({ key: k, label: base?.label ?? human(k), ...(hint ? { hint } : {}), ...own })
  }
  return { options, skip }
}

export function fromSpec(name, spec) {
  const kind = { image: 'image', video: 'video', music: 'speech', audio: 'speech' }[spec.kind]
  if (!kind || spec.required.some(k => !KNOWN[k])) return null
  const p = spec.props, fields = {}, values = {}
  for (const [k, v] of Object.entries(p)) if (KNOWN[k] && !(KNOWN[k] === 'sound' && v.type !== 'boolean')) fields[KNOWN[k]] ??= v.type === 'array' ? `${k}[]` : k
  // a video's one image beside its end frame (Hailuo 02's image_url and end_image_url) is its first frame
  if (kind === 'video' && fields.last_frame && !fields.first_frame && fields.images && !fields.images.endsWith('[]')) (fields.first_frame = fields.images, delete fields.images)
  // a size given as ratios (Qwen 3's image_size: 16:9…) is its ratio
  if (!fields.aspect_ratio && p.image_size?.enum?.some(r => /^\d+:\d+$/.test(r))) fields.aspect_ratio = 'image_size'
  const res = (p.resolution?.enum ?? []).map(r => ({ r, norm: RES.find(x => x.toLowerCase() === r.toLowerCase()) })).filter(x => x.norm)
  for (const { r, norm } of res) if (r !== norm) (values.resolution ??= {})[norm] = r
  if (p.duration?.type === 'string') values.duration = 'string'
  const ratios = (p[fields.aspect_ratio]?.enum ?? []).filter(r => /^\d+(\.\d+)?:\d+(\.\d+)?$/.test(r)).toSorted((a, b) => ratio(a) - ratio(b))
  const durations = (p.duration?.enum ?? []).map(Number).filter(Number.isInteger).toSorted((a, b) => a - b)
  const needs = k => spec.required.includes(Object.keys(p).find(x => KNOWN[x] === k))
  // « GPT Image-2 - Text to Image » under GPT Image: the lab, the name without it; a page of several models names each
  const lab = spec.lab ?? name.split('/')[0], titled = spec.title && spec.models.length === 1 ? shorten(spec.title, lab) : null
  const { options, skip } = catalogOptions(p, fields)
  const m = { id: name, lab, name: titled ?? name.split('/').at(-1), kie: name, fields, values, price: [], new: true, options, skip,
    resolutions: res.length ? res.map(x => x.norm).toSorted((a, b) => RES.indexOf(a) - RES.indexOf(b)) : null, aspect_ratios: ratios.length ? ratios : null, seed: !!p.seed }
  if (kind === 'image') return { ...m, role: !fields.images ? 'create' : needs('images') ? 'edit' : 'both', max_images: 1, references: fields.images ? +(p[Object.keys(p).find(x => KNOWN[x] === 'images')].maxItems ?? 1) : 0, quality: null, background: p.background?.enum.length ? p.background.enum : null }
  if (kind === 'video') return { ...m, role: needs('video') ? (/upscale/.test(name) ? 'upscale' : 'edit') : needs('audio') && needs('images') ? 'avatar' : 'generate',
    durations: durations.length ? durations : null, frames: ['first_frame', 'last_frame'].filter(f => fields[f]), references: fields.images ? +(p[Object.keys(p).find(x => KNOWN[x] === 'images')].maxItems ?? 1) : 0,
    videos: fields.video ? 1 : 0, audios: fields.audio ? 1 : 0, sound: !!fields.sound, follow: false, mix: false, upscale: fields.factor ? { factors: (p.upscale_factor?.enum ?? ['2']).map(Number) } : null }
  return fields.text ? { ...m, role: 'speech', voices: p.voice?.enum.length ? p.voice.enum : null } : null
}

// the models Kie lists that the hand list lacks, from its docs pages (each read once, then kept); its prices
async function fetchCatalog(hand, before) {
  // the list's own, and the ones it leaves out on purpose (its left, each with why)
  const known = new Set([...['image', 'video', 'speech'].flatMap(k => hand[k] ?? []).flatMap(kieNames), ...Object.keys(hand.left ?? {})])
  const paths = await fetch(`${base()}/api/v1/playground/model-paths`, { signal: AbortSignal.timeout(15e3) }).then(r => r.json()).then(j => j.data ?? [])
  const index = await fetch(`${docs()}/llms.txt`, { signal: AbortSignal.timeout(15e3) }).then(r => r.text())
  const pages = { ...before?.pages }
  const urls = [...new Set(index.match(/https?:\/\/[^\s)]+\.md/g) ?? [])].filter(u => !u.includes('/cn/') && /\/(market|veo3-api|runway-api)\//.test(u) && !/\/(chat|claude|codex|gemini|grok|deepseek|kimi|common)\//.test(u))
  // each page read once (again when kept before its title was: 2026-10-31)
  for (const u of urls.filter(u => !pages[u] || !('title' in pages[u]))) {
    const spec = await fetch(u, { signal: AbortSignal.timeout(15e3) }).then(r => (r.ok ? r.text() : '')).then(readSpec).catch(() => null)
    pages[u] = spec ?? { models: [], title: null }
  }
  const out = { image: [], video: [], speech: [], unwired: [] }
  for (const name of paths.filter(n => !known.has(n))) {
    const spec = Object.values(pages).find(s => s.models?.includes(name))
    if (!spec || spec.gone) continue
    const m = fromSpec(name, spec)
    if (!m) { if (['image', 'video', 'music', 'audio'].includes(spec.kind)) out.unwired.push(name); continue }
    out[m.role === 'speech' ? 'speech' : spec.kind === 'image' ? 'image' : 'video'].push(m)
  }
  return { at: new Date().toISOString(), pages, ...out }
}

// each model of a catalog keeps the date it first showed (Settings lists the newest first); one there before dates were
// kept has none
const stamp = (next, prev) => {
  const was = new Map(['image', 'video', 'speech'].flatMap(k => (prev?.[k] ?? []).map(m => [m.id, m.since ?? null])))
  for (const k of ['image', 'video', 'speech']) for (const m of next[k] ?? []) m.since = was.has(m.id) ? was.get(m.id) : next.at
  return next
}
let catalog = null, prices = null, pending = { prices: null, catalog: null }
const old = c => !c || Date.now() - Date.parse(c.checked ?? c.at) > DAY
// one of them read again when over a day old; a failed read keeps what was there and waits a day (this process),
// forced it says why
function freshen(name, force) {
  if (name === 'prices') prices ??= readCache('prices')
  else catalog ??= readCache('catalog')
  if (!force && !old(name === 'prices' ? prices : catalog)) return Promise.resolve()
  pending[name] ??= (name === 'prices' ? fetchPrices() : fetchCatalog(list(), catalog).then(c => stamp(c, catalog))).then(v => {
    if (name === 'prices') prices = writeCache('prices', v)
    else catalog = writeCache('catalog', v)
  }, e => {
    if (force) throw e
    if (name === 'prices') prices = { rows: {}, ...prices, checked: new Date().toISOString() }
    else catalog = { image: [], video: [], speech: [], unwired: [], ...catalog, checked: new Date().toISOString() }
  }).finally(() => { pending[name] = null })
  return pending[name]
}
// the prices before any list (7 short reads); the catalog reads a page of docs per new model (45 s the first time,
// 2026-10-31): the dashboard's server reads it behind (at its start, then once a day), a command only on --refresh
const serving = () => process.argv[2] === 'serve'

// the hand list's entry, or the catalog's, for a model id
// its helpers' tasks, run beside it: Grok's Segment Map and Segment Edit, OmniHuman's detections, Gemini Omni's Extend
export const helpers = m => [m.segments?.map, m.segments?.edit, m.detect?.subjects, m.detect?.person, m.extend?.model].filter(Boolean)
const kieNames = m => [...(typeof m.kie === 'string' ? [m.kie] : Object.values(m.kie ?? {}).map(v => v.model ?? v)), ...helpers(m)]
export const akaOf = m => [...new Set([...(m.aka ?? []), ...kieNames(m)])].filter(n => n !== m.id && n !== 'suno')
function entry(kind, id) {
  const m = list()[kind]?.find(x => x.id === id) ?? list()[kind]?.find(x => akaOf(x).includes(id)) ?? catalog?.[kind]?.find(x => x.id === id)
  if (!m) throw new Error(`no ${kind} model ${id} on Kie: media.mjs models ${kind === 'speech' ? 'audio' : kind}`)
  return m
}
// the Kie model of a mode, and that mode's own constants: a missing mode falls back frames → refs → text
const FALLBACK = { frames: ['frames', 'refs', 'text'], refs: ['refs', 'text'], video: ['video'], avatar: ['avatar', 'refs', 'text'], text: ['text', 'refs'] }
function kieModel(m, mode) {
  if (typeof m.kie === 'string') return { model: m.kie, set: {} }
  const v = FALLBACK[mode].map(k => m.kie[k]).find(Boolean)
  if (!v) throw new Error(`${m.name} on Kie takes no ${mode === 'video' ? 'video' : mode === 'text' ? 'prompt alone' : mode}`)
  return typeof v === 'string' ? { model: v, set: {} } : { model: v.model, set: v.set ?? {}, fields: v.fields }
}
// the engine's values under the model's input keys: « key[] » takes a list, the rest one value, cast as it says; a mode
// can name some of them its own way (Wan 2.7: the audio is text-to-video's audio_url, image-to-video's driving audio)
export function build(m, mode, vals) {
  const { model, set, fields: own } = kieModel(m, mode), input = { ...m.set, ...set }, fields = { ...m.fields, ...own }
  for (const [name, v] of Object.entries(vals)) {
    const key = fields[name], rule = m.values?.[name]
    if (!key || v == null || v === '' || (Array.isArray(v) && !v.length)) continue
    // Ideogram's Character Remix: the image remixed, the character, then the style references
    if (Array.isArray(key)) {
      const all = [v].flat()
      key.forEach((k, i) => { const part = i === key.length - 1 ? all.slice(i) : all.slice(i, i + 1); if (part.length) input[k.replace(/\[\]$/, '')] = k.endsWith('[]') ? part : part[0] })
      continue
    }
    const cast = x => (rule === 'string' ? String(x) : rule === 'number' ? +x : rule && typeof rule === 'object' ? (rule[x] ?? x) : x)
    if (key.endsWith('[]')) input[key.slice(0, -2)] = [...(input[key.slice(0, -2)] ?? []), ...[v].flat().map(cast)]
    else input[key] = cast([v].flat()[0])
  }
  // a model that wants each input named in its prompt (Kling 4.0's @image_1, HappyHorse's [Image 1]): the names the
  // prompt lacks added at its end
  const names = Object.entries(m.cite ?? {}).flatMap(([name, t]) => (fields[name] ? [vals[name]].flat().filter(Boolean).map((_, i) => t.replace('{n}', i + 1)) : []))
  const missing = names.filter(t => !String(input.prompt ?? '').includes(t))
  if (fields.prompt && missing.length) input[fields.prompt] = `${input[fields.prompt] ?? ''} (${missing.join(', ')})`.trim()
  return { model, input }
}
const modeOf = (kind, m, has) => (kind === 'image' ? (has.images ? 'refs' : 'text')
  : has.video ? 'video' : m.role === 'avatar' ? 'avatar' : has.frames ? 'frames' : has.images ? 'refs' : 'text')

// ---------- prices: the price API's rows, picked by the request's settings ----------

// how much of a row this request is: seconds, images, characters or tokens (Gemini speech ≈ 25 audio tokens a
// second, 1.5 s + 14 characters a second: OpenRouter's measure, 2026-10-31)
// GPT Image 2.6 on Kie bills tokens: OpenAI's counts by quality at 1K, by area above (2K 4×, 4K 2880² px)
// ponytail: OpenAI's published counts for its earlier models, scaled by area; to measure on a real bill
const AREA = { '1K': 1, '2K': 4, '4K': 7.91 }
function gptTokens(desc, est) {
  if (/Image Output/.test(desc)) return imageTokens('openai/gpt-image-2.6', est.resolution, est.quality, est.ratio) * (AREA[est.resolution] ?? 1) * (est.n ?? 1)
  if (/Image Input/.test(desc)) return (est.sizes?.length ? est.sizes : Array(est.refs ?? 0).fill([])).reduce((a, s) => a + inputTokens('openai/', s), 0)
  return (typeof est.text === 'string' ? est.text.length : est.text ?? 0) / 4
}
function amountOf(row, desc, est, rule) {
  const chars = typeof est.text === 'string' ? est.text.length : est.text ?? 0
  // an edit priced before its video is chosen: 5 s, like a new shot; a model whose length isn't asked: Kie's default,
  // said by its rule (Grok's 6 s)
  // a video sent billed apart (HappyWan Prime's « input video » row): its seconds; an add-on of the output alone (Kling's
  // HDR) never counts them
  if (/second/.test(row.unit) && /input video$/i.test(desc)) return est.source_duration ?? 0
  if (/second/.test(row.unit)) return (est.duration ?? est.source_duration ?? rule.seconds ?? 5) + (rule.in && est.input === 'video' && !/output seconds only/.test(desc) ? est.source_duration ?? 0 : 0)
  // an input image's row (Qwen Image 3.0's, Seedream 5.5's, a reference image's) counts the images sent; a count a setting
  // gives (layers: the most asked, or the model's most when it decides)
  // (a list counts its items: Nano Banana 3 Segment's objects, one image each)
  if (/image/.test(row.unit)) return /, input\b|input image|reference image/i.test(desc) ? est.refs ?? est.images ?? 1 : rule.count ? (Array.isArray(est[rule.count]) ? est[rule.count].length : Number.isFinite(+est[rule.count]) ? +est[rule.count] : rule.max) : est.n ?? 1
  if (/million tokens/.test(row.unit) && rule.tokens === 'gpt') return gptTokens(desc, est) / 1e6
  if (/1000 char/.test(row.unit)) return chars / 1000
  if (/million tokens/.test(row.unit)) return (/input/i.test(desc) ? chars / 4 : 25 * (1.5 + chars / 14)) / 1e6
  return 1
}
export function estimateKie(kind, m, est, rows = prices?.rows ?? {}) {
  if (!m.pricing?.length) return { amount: null, unit: 'usd', known: false, detail: CATALOG_PRICES.none[m.model] ?? (m.new ? 'new on Kie: its price is not in the list yet' : 'no price on Kie\'s list') }
  const mode = modeOf(kind, m, { images: (est.refs ?? est.images ?? 0) > 0, video: est.input === 'video', frames: est.input === 'image' })
  // the model's options as asked, else their defaults (Ideogram's speed, Kling's HDR, the layers asked)
  const options = Object.fromEntries((m.params?.options ?? []).map(o => [o.key, est.options?.[o.key] ?? o.default]))
  const ctx = { ...options, ...est, mode, input: mode === 'video' ? 'video' : mode === 'text' ? 'text' : 'image' }
  const rule = m.pricing.find(r => Object.entries(r.when ?? {}).every(([k, v]) => String(ctx[k]) === String(v)))
  // a price that hangs on what the model decides (how many layers it returns)
  if (rule?.unknown) return { amount: null, unit: 'usd', known: false, detail: rule.unknown }
  // GPT Image 2.6's SVG: its image known, the tokens a language model writes it with not (plus)
  const descs = [rule?.row].flat().filter(Boolean)
  if (!rule || descs.some(d => !rows[d])) return { amount: null, unit: 'usd', known: false, detail: rule ? 'Kie\'s price list not read yet' : 'no price for these settings' }
  let usd = 0, credits = 0
  const parts = descs.map(d => {
    const r = rows[d], q = amountOf(r, d, ctx, rule)
    usd += r.usd * q
    credits += r.credits * q
    return /second/.test(r.unit) ? `${r.credits} credits/s × ${+q.toFixed(2)} s` : /image/.test(r.unit) ? `${r.credits} credits × ${q}${rule.count && !Array.isArray(ctx[rule.count]) && !Number.isFinite(+ctx[rule.count]) && rule.max > 1 ? ' at most' : ''}`
      : /million tokens/.test(r.unit) ? `${r.credits} credits per million tokens × ${Math.round(q * 1e6)}` : `${r.credits} credits ${r.unit}`
  })
  return { amount: Math.round(usd * 1e4) / 1e4, unit: 'usd', known: !rule.plus, credits: Math.round(credits * 100) / 100, detail: `${parts.join(' + ')} = ${Math.round(credits * 100) / 100} credits${rule.plus ? `, ${rule.plus}` : ''}` }
}

// ---------- the tasks ----------

// Suno's tasks by what they do, all through createTask; those that take a version (V6, V6 Mini, V6 Wild)
export const SUNO = { music: 'ai-music-api/generate', extend: 'ai-music-api/extend', upload_extend: 'ai-music-api/upload-and-extend-audio',
  cover: 'ai-music-api/upload-and-cover-audio', add_vocals: 'ai-music-api/add-vocals', add_instrumental: 'ai-music-api/add-instrumental',
  replace: 'ai-music-api/replace-section', mashup: 'ai-music-api/mashup', sounds: 'ai-music-api/sounds', stems: 'ai-music-api/separate-vocals',
  wav: 'ai-music-api/convert-to-wav-format', timings: 'ai-music-api/timeStamped-lyrics', video: 'ai-music-api/create-music-video',
  midi: 'ai-music-api/generate-midi-from-audio', persona: 'ai-music-api/generate-persona', lyrics: 'ai-music-api/generate-lyrics',
  boost: 'ai-music-api/boost-music-style', phrase: 'ai-music-api/validation-phrase', voice: 'ai-music-api/create-voice', check: 'ai-music-api/check-voice' }
const VERSIONED = new Set(['music', 'extend', 'upload_extend', 'cover', 'add_vocals', 'add_instrumental', 'replace', 'mashup', 'sounds'])
// answered at once, no task to follow (their docs, 2026-10-31: timed lyrics, a persona, a voice's check)
const SYNC = new Set(['timings', 'persona', 'check'])
// a task's record once it ends: Suno's takes are under response.data, the others' files and data in resultJson
// ready: a task that answers before it ends (Suno's validation phrase: its phrase while it waits for the recording)
async function record(id, progress, ready) {
  for (;;) {
    const d = (await get(`/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(id)}`)).data, state = STATUS[d.state] ?? d.state
    if (state === 'failed') throw new Error(`${d.failMsg || 'the generation failed'}${d.failCode ? ` (${d.failCode})` : ''}`)
    if (ready && d.resultJson) {
      let result = {}
      try { result = JSON.parse(d.resultJson) } catch { /* not yet */ }
      if (ready(result)) return { id, result, response: null, cost: null }
    }
    if (state === 'completed') {
      let result = {}
      try { result = d.resultJson ? JSON.parse(d.resultJson) : {} } catch { /* none */ }
      return { id, result, response: d.response ?? null, cost: d.creditsConsumed != null ? Math.round(d.creditsConsumed * USD * 1e4) / 1e4 : null }
    }
    progress?.(`${state === 'pending' ? 'queued' : 'generating'} on Kie (${id})`)
    await sleep(POLL())
  }
}
// what a task made: Suno's takes (out-1, out-2) with their covers and words, or its files (named by Kie: a stem's ends
// with its name), and its data as given
const pickUrl = (o, ...keys) => keys.map(k => o?.[k]).find(v => typeof v === 'string' && /^https?:/.test(v))
export function made(r) {
  const data = r.result?.resultObject ?? r.result ?? {}
  const takes = [r.response?.data, r.response?.sunoData, data?.data, data?.sunoData].find(Array.isArray) ?? []
  if (takes.length && takes.some(t => pickUrl(t, 'audio_url', 'audioUrl'))) {
    const files = takes.flatMap((t, i) => [{ url: pickUrl(t, 'audio_url', 'audioUrl'), name: `out-${i + 1}` }, ...(pickUrl(t, 'image_url', 'imageUrl') ? [{ url: pickUrl(t, 'image_url', 'imageUrl'), name: `cover-${i + 1}` }] : [])])
    return { files, data, tracks: takes.map((t, i) => ({ file: `out-${i + 1}`, audio_id: t.id ?? t.audioId ?? null, title: t.title ?? '', tags: t.tags ?? '', lyrics: t.prompt ?? t.lyrics ?? '', duration: t.duration ?? null })) }
  }
  // a text Kie puts among its « URLs » (Boost style's: the style written out) is a text, not a file
  const all = r.result?.resultUrls ?? [], urls = all.filter(u => /^https?:/.test(u)), safe = s => s.replace(/[^\w-]/g, '_')
  // one instrument taken out (Stems): each take's instrument alone, and the song without it
  const apart = new Map((data.origin_data ?? []).flatMap((x, i) => [[x.extract, ''], [x.remove, 'without-']].filter(([o]) => pickUrl(o, 'audio_url'))
    .map(([o, pre]) => [decodeURI(o.audio_url), `${pre}${safe(o.stem_type_group_name ?? 'stem')}-${i + 1}`])))
  const named = u => apart.get(decodeURI(u)) ?? (urls.length > 1 ? safe(decodeURIComponent(path.parse(new URL(u).pathname).name)) : 'out')
  return { files: urls.map(u => ({ url: u, name: named(u) })), data, tracks: null, texts: all.filter(u => !/^https?:/.test(u)) }
}

// Kling 4.0's element tag by the Library's type
const TAGS = { character: 'character', outfit: 'costume', object: 'prop', brand: 'prop', location: 'scene', pose: 'others', other: 'others' }
const STATUS = { waiting: 'pending', queuing: 'pending', generating: 'in_progress', success: 'completed', fail: 'failed' }
async function status(id) {
  const d = (await get(`/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(id)}`)).data
  const result = (() => { try { return d.resultJson ? JSON.parse(d.resultJson) : d.response ?? {} } catch { return {} } })()
  // the last frame, when asked (return_last_frame)
  // (Seedream's layers: each its name and box, in resultObject)
  return { status: STATUS[d.state] ?? d.state, urls: result.resultUrls ?? [], extra: result.lastFrameUrl ? { 'last-frame': result.lastFrameUrl } : {}, cost: d.creditsConsumed != null ? Math.round(d.creditsConsumed * USD * 1e4) / 1e4 : null,
    layers: result.resultObject?.layers_data ?? null,
    credits: d.creditsConsumed ?? null, error: d.state === 'fail' ? `${d.failMsg || 'the generation failed'}${d.failCode ? ` (${d.failCode})` : ''}` : null }
}
// an image or a voice: its task followed here till its files
async function finish(id, progress) {
  for (;;) {
    const s = await status(id)
    if (s.status === 'completed') return s
    if (s.status === 'failed') throw new Error(s.error)
    progress?.(`${s.status === 'pending' ? 'queued' : 'generating'} on Kie (${id})`)
    await sleep(POLL())
  }
}
const download = async url => {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`Kie's file ${url}: ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}
const extOf = url => path.extname(new URL(url).pathname).slice(1).toLowerCase()

// a model's options into its input, by the names its docs give them: a palette as its shares, a file uploaded, a list
// of one when it takes a list; loop is Grok's (its first frame as loop_url), handled with the frames
async function withOptions(m, input, options = {}) {
  const list = resolveOptions(m.options)
  // a switch the model's list turns on where its API has it off (Kling 4.0 keeps its video's sound) is sent on
  for (const o of list) if (o.type === 'switch' && o.default === true && OPTIONS[o.key]?.default === false && !(o.key in options)) input[o.key] = true
  for (const [k, v] of Object.entries(options)) {
    const o = list.find(x => x.key === k)
    if (!o || k === 'loop') continue
    // (areas drawn are in the prompt already: Seedream's <bbox>)
    if (o.type === 'boxes') continue
    const value = o.transform === 'palette' ? palette(v) : o.type === 'file' ? await upload(v) : o.type === 'lines' ? lines(v) : v
    // a key inside an object of its input (GPT Image 2.6's svg.model)
    const at = (o.send ?? k).split('.'), last = at.pop()
    let box = input
    for (const p of at) box = box[p] ??= {}
    box[last] = o.wrap ? [value] : value
  }
  return input
}

// a list one item a line (Nano Banana 3's objects to cut out, its layers' descriptions)
export const lines = v => (Array.isArray(v) ? v : String(v).split('\n')).map(x => String(x).trim()).filter(Boolean)

export default {
  id: 'kie',
  label: 'Kie.ai',
  unit: 'usd',
  key: () => !!process.env.KIE_API_KEY,
  // the files go by Kie's upload, not by a tunnel
  upload,

  async refresh() {
    const before = new Set(['image', 'video', 'speech'].flatMap(k => (catalog ?? readCache('catalog'))?.[k]?.map(m => m.id) ?? []))
    await Promise.all([freshen('prices', true), freshen('catalog', true)])
    const added = Object.fromEntries(['image', 'video', 'speech'].map(k => [k, catalog[k].map(m => ({ id: `kie:${m.id}`, name: m.name, found: !before.has(m.id) }))]))
    return { at: catalog.at, added, unwired: catalog.unwired ?? [], prices: Object.keys(prices?.rows ?? {}).length }
  },
  catalogInfo() {
    const c = catalog ?? readCache('catalog'), p = prices ?? readCache('prices')
    return { at: c?.at ?? null, added: c ? c.image.length + c.video.length + c.speech.length : 0, prices_at: p?.at ?? null }
  },

  async models(kind) {
    await freshen('prices')
    catalog ??= readCache('catalog')
    if (serving()) freshen('catalog').catch(() => {})
    const hand = list()[kind]
    if (!hand) throw new Error(`no ${kind} models on Kie`)
    // (a catalog read before the list took one of its models in shows it no more)
    const ids = new Set(hand.map(m => m.id)), names = new Set([...hand.flatMap(kieNames), ...Object.keys(list().left ?? {})])
    return [...hand, ...(catalog?.[kind] ?? []).filter(m => !ids.has(m.id) && !names.has(m.kie))].map(m => ({
      ...(m.new ? { new: true, from: null, since: m.since ?? null } : {}), ...(m.note ? { note: m.note } : {}),
      model: m.id, name: `${m.lab}: ${m.name}`, lab: m.lab, kind, role: m.role, ...(m.new ? {} : { aka: akaOf(m) }),
      params: kind === 'image'
        ? { resolution: m.resolutions, aspect_ratio: m.aspect_ratios, n: { min: 1, max: m.max_images ?? 1 }, references: m.references ?? 0, seed: !!m.seed, quality: m.quality ?? null, background: m.background ?? null, options: resolveOptions(m.options),
          // a painted area as a mask apart (its colors: white or black where it changes, or clear on black), a reference
          // video (Nano Banana 3), Grok's segments picked by their numbers
          mask: m.mask ? { color: m.mask.color, alone: !!m.mask.alone, required: !!m.mask.required, not: m.mask.not ?? null, drop: m.mask.drop ?? [] } : null, video_ref: !!m.video_ref, segments: !!m.segments,
          // a drawing laid over the first image apart (GPT Image 2.6's markup), the image with its object circled (Nano
          // Banana 3 Segment), an image split into layers (Nano Banana 3, Seedream)
          markup: !!m.markup, marked: !!m.marked, layers: !!m.layers }
        : kind === 'video'
          ? { resolution: m.resolutions, aspect_ratio: m.aspect_ratios, duration: m.durations, frames: m.frames ?? [], references: m.references ?? null, audio: !!m.sound, seed: !!m.seed,
            creativity: false, factor: !!m.upscale, factors: m.upscale?.factors ?? null, min_pixels: null, mix: !!m.mix, follow: !!m.follow, videos: m.videos ?? 0, audios: m.audios ?? 0,
            // Kling's named elements: how many, and whether they go with a frame
            elements: m.elements?.max ?? 0, elements_with_frames: m.elements?.frames !== false, element_voice: !!m.elements?.voice, element_voice_seconds: m.elements?.voice_seconds ?? null,
            // its editors: Kling's shots, middle frames (Grok's at their times), OmniHuman's masks of who speaks, Kling
            // 4.0's voices of the Library, Seedance 2.5's draft then its final
            shots: m.shots ?? null, mid_frames: m.mid_frames ?? null, cite: m.cite ?? null, ref_seconds: m.ref_seconds ?? null, materials: m.materials ?? null, element_views: m.element_views ?? null, follows_audio: !!m.follows_audio, masks: m.masks?.max ?? 0, named_voices: m.named_voices?.max ?? 0, draft: !!m.draft,
            // a sound's length makes its frames (Wan 2.2 Speech to Video: 40 to 120 at 16 a second)
            // the sound it takes, in seconds (OmniHuman 2.0: 4 to 300)
            audio_seconds: m.audio_seconds ?? null,
            audio_frames: m.audio_frames ?? null, sound_or_frames: !!m.sound_or_frames, prompt: !m.fields || !!m.fields.prompt || typeof m.kie !== 'string', options: resolveOptions(m.options),
            // Gemini Omni 1.2's Extend (its own videos, by their task), OmniHuman's detection of who is in the photo
            extend: m.extend ? { resolutions: m.extend.resolutions, durations: m.extend.durations, references: m.extend.references } : null, detect: !!m.detect }
          // a voice: its voices (ElevenLabs' with their samples), a dialogue of 2 (Gemini) or of several (Eleven v3)
          : { voices: m.voices ?? null, voice_info: voiceInfo(m.voices), clone: false, dialogue: !!m.dialogue, speakers: m.dialogue === 'gemini' ? 2 : m.speakers ?? 0, tags: !!m.tags, seed: !!m.seed, options: resolveOptions(m.options) },
      pricing: m.price?.length ? m.price : CATALOG_PRICES.models[m.id] ?? [],
    }))
  },

  estimate: (kind, m, req) => estimateKie(kind, m, req),

  async image({ model, prompt, refs = [], n, resolution, aspect_ratio, quality, background, seed, options, mask, video_ref, segments, markup, marked }, { progress } = {}) {
    const m = entry('image', model)
    // Grok's Segment Edit: the segments of its Segment Map task by their numbers, the image not sent again
    const task = segments
      ? await create(m.segments.edit, { prompt, task_id: segments.task_id, mask_indexs: segments.indexes }, progress)
      : await (async () => {
        const images = await Promise.all(refs.map(upload))
        // a format made from words only (GPT Image 2.6 Economy's GIF)
        for (const o of resolveOptions(m.options)) {
          const v = o.values?.find(x => typeof x === 'object' && x.value === options?.[o.key])
          if (v?.text_only && images.length) throw new Error(`${m.name} makes a ${v.label} from words only: remove the images`)
        }
        const { model: name, input } = build(m, modeOf('image', m, { images: images.length }), { prompt, images, resolution, aspect_ratio, quality, background, seed, n: n > 1 ? n : undefined })
        // the painted area apart, with what its model wants beside it (Nano Banana 3: its own ratio, no background asked)
        if (mask) {
          input[m.mask.key] = await upload(mask)
          Object.assign(input, m.mask.set ?? {})
          for (const k of m.mask.drop ?? []) delete input[k]
        }
        // a reference video's file (its link is an option); a drawing over the first image, apart; the image with its
        // object circled
        if (video_ref) input[m.video_ref.key] = await upload(video_ref)
        if (markup) input[m.markup.key] = await upload(markup)
        if (marked) input[m.marked.key] = await upload(marked)
        // (the object circled stands for the objects named: none named, no default sent beside it)
        if (marked && m.marked.instead_of && !options?.[m.marked.instead_of]) delete input[m.marked.instead_of]
        return create(name, await withOptions(m, input, options), progress)
      })()
    const s = await finish(task, progress)
    return { files: await Promise.all(s.urls.map(async u => ({ data: await download(u), type: `image/${extOf(u).replace('jpg', 'jpeg') || 'png'}` }))), cost: s.cost, task,
      // (Seedream's layers, each beside its file: its name)
      ...(s.layers ? { layers: s.urls.map((u, i) => s.layers.find(l => l.url === u) ?? s.layers[i] ?? null) } : {}) }
  },

  // Grok's Segment Map (free): the image's segments, each its mask, name and number, and the task Segment Edit takes
  async segmentMap(file, { progress } = {}) {
    const m = list().image.find(x => x.segments)
    const r = await record(await create(m.segments.map, { image_url: await upload(file) }, progress), progress)
    return { task_id: r.id, segments: (r.result?.resultObject?.segments ?? []).map(s => ({ index: s.index, name: s.name, url: s.maskUrl })) }
  },
  // OmniHuman 1.5's detections (free): whether the photo shows a person, and the masks of who is in it (5 at most)
  async detectPeople(file, { progress } = {}) {
    const m = list().video.find(x => x.detect), url = await upload(file)
    const [person, subjects] = await Promise.all([m.detect.person, m.detect.subjects].map(async name => (await record(await create(name, { image_url: url }, progress), progress)).result?.resultObject ?? {}))
    return { person: person.subject_status !== 0, masks: subjects.mask_urls ?? [] }
  },

  // refs: images as data: URLs, videos and voices as files; all uploaded first
  async video({ model, prompt, frames = {}, refs = [], elements = [], duration, resolution, aspect_ratio, generate_audio, seed, upscale_factor, options = {}, shots, mid_frames = [], masks = [], voices = [], draft_of, audio_seconds, extend_of }, { progress } = {}) {
    const m = entry('video', model)
    // Seedance 2.5's final, from its draft: the draft's task and the final's resolution, nothing else
    if (draft_of) return { id: await create(m.draft.model, await withOptions(m, { draft_task_id: draft_of, resolution: m.draft.resolution }, Object.fromEntries(Object.entries(options).filter(([k]) => ['output_format', 'return_last_frame'].includes(k)))), progress) }
    const up = r => upload(r.url ?? r.file), of = kind => Promise.all(refs.filter(r => r.kind === kind).map(up))
    const [images, video, audio] = await Promise.all([of('image'), of('video'), of('audio')])
    // Gemini Omni 1.2's Extend: its own video continued by its task, the reference images beside
    if (extend_of) return { id: await create(m.extend.model, { task_id: extend_of, prompt, duration, ...(images.length ? { image_urls: images } : {}) }, progress) }
    let first_frame = frames.first_frame && await upload(frames.first_frame), last_frame = frames.last_frame && await upload(frames.last_frame)
    // Grok's loop: its first frame starts and ends the video, sent as loop_url alone
    const loop = options.loop && first_frame
    if (loop) [first_frame, last_frame] = [undefined, undefined]
    // middle frames go to the keyframe mode (Kling 4.0's keyframe-to-video), first frame or not
    const mode = modeOf('video', m, { video: video.length, frames: frames.first_frame || frames.last_frame || (m.mid_frames && mid_frames.length), images: images.length })
    // a video to edit, named first when the model wants its inputs cited (« In @video_1: replace… »), not at the end
    const said = m.cite?.video && refs.some(r => r.source) ? m.cite.video.replace('{n}', 1) : null
    if (said && !String(prompt ?? '').includes(said)) prompt = `In ${said}: ${prompt ?? ''}`.trim()
    const { model: name, input } = build(m, mode, { prompt, first_frame, last_frame, images, video, audio, duration, resolution, aspect_ratio, sound: generate_audio, seed, factor: upscale_factor })
    if (loop) input.loop_url = await upload(frames.first_frame)
    // the cited Elements, each whole: its name in the prompt, its words, its 2 to 4 images (Kling 4.0 a tag too)
    const el = m.elements
    if (el && elements.length) input[el.key] = await Promise.all(elements.map(async e => ({ name: e.name, description: (e.words || e.name).slice(0, 100),
      [el.images]: await Promise.all(e.files.map(upload)), ...(el.tag ? { tag: TAGS[e.type] ?? 'others' } : {}), ...(el.voice && e.voice ? { [el.voice.replace(/\[\]$/, '')]: el.voice.endsWith('[]') ? [await upload(e.voice)] : await upload(e.voice) } : {}) })))
    // Kling's shots: each its words and seconds, the length their sum
    if (m.shots && shots?.length) Object.assign(input, { [m.shots.flag]: true, [m.shots.key]: shots.map(x => ({ prompt: x.prompt, duration: x.duration })) })
    // the middle frames, in order (Kling 4.0, cited @keyframe_n) or each at its time (Grok)
    if (m.mid_frames && mid_frames.length) {
      const urls = await Promise.all(mid_frames.map(f => upload(f.url ?? f.file)))
      input[m.mid_frames.key] = m.mid_frames.timed ? urls.map((url, i) => ({ url, timestamp_s: Math.round(mid_frames[i].at) })) : urls
      // each cited in the prompt when the model wants it (@keyframe_1…), added at its end when it lacks one
      const cites = m.mid_frames.cite ? urls.map((_, i) => m.mid_frames.cite.replace('{n}', i + 1)).filter(t => !String(input.prompt ?? '').includes(t)) : []
      if (cites.length) input.prompt = `${input.prompt ?? ''} (${cites.join(', ')})`.trim()
    }
    // OmniHuman's masks: who in the photo speaks
    if (m.masks && masks.length) input[m.masks.key] = await Promise.all(masks.map(upload))
    // Kling 4.0's voices of the Library, cited @name
    if (m.named_voices && voices.length) input[m.named_voices.key] = await Promise.all(voices.map(async v => ({ name: v.name, audio_url: await upload(v.file) })))
    // its frames from the sound's length, at its rate, in its steps
    if (m.audio_frames && audio_seconds) {
      const a = m.audio_frames
      Object.assign(input, { num_frames: Math.min(a.max, Math.max(a.min, Math.round((audio_seconds * a.fps) / a.step) * a.step)), frames_per_second: a.fps })
    }
    return { id: await create(name, await withOptions(m, input, options), progress) }
  },
  poll: job => status(job.id),
  download,

  async speech({ model, text, voice, refs = [], instructions, dialogue, options }, { progress } = {}) {
    const m = entry('speech', model)
    // Gemini's clone on Kie also wants the person's recorded consent: not offered
    if (refs.length) throw Object.assign(new Error(`${m.name} on Kie clones no voice: pick a preset voice, or switch the router to OpenRouter in Settings`), { status: 400 })
    // Gemini: one speaker or two, a voice each, its turns in order, « how it sounds » as each turn's style; Eleven v3:
    // its lines, each its voice (one line for one voice)
    const lines = dialogue?.length ? dialogue : [{ voice, text }], speakers = [...new Set(lines.map(l => l.voice ?? ''))]
    const id = v => `Speaker ${speakers.indexOf(v ?? '') + 1}`
    const { model: name, input } = m.dialogue === 'gemini'
      ? { model: kieModel(m, 'text').model, input: { ...m.set, speakers: speakers.map(v => ({ speaker_id: id(v), ...(v ? { voice_name: v } : {}) })),
        dialogue_turns: lines.map(l => ({ speaker_id: id(l.voice), text: l.text, ...(instructions ? { style: instructions } : {}) })) } }
      : m.dialogue === 'list'
        ? { model: kieModel(m, 'text').model, input: { ...m.set, dialogue: lines.map(l => ({ text: l.text, voice: l.voice || m.voices[0] })) } }
        : build(m, 'text', { text, voice: voice ?? m.voices?.[0] })
    await withOptions(m, input, options)
    const s = await finish(await create(name, input, progress), progress)
    return { data: await download(s.urls[0]), format: extOf(s.urls[0]) || 'mp3', cost: s.cost }
  },

  // music and sounds (Suno), their edits and extras, and the Voice Isolator: the files uploaded under the keys asked,
  // the task followed to its end. What it made: its files named by what they are (Suno's takes and their covers), its
  // data (lyrics, timings, a persona's id…) and its task's id for what follows from it (an extend, the stems)
  async audio({ model, action, input = {}, files = {}, options = {} }, { progress } = {}) {
    const m = entry('speech', model), name = m.kie === 'suno' ? SUNO[action] : m.kie
    if (!name) throw new Error(`${m.name} on Kie does no ${action}`)
    for (const [k, f] of Object.entries(files)) input[k] = Array.isArray(f) ? await Promise.all(f.map(upload)) : await upload(f)
    // a Suno version where the task takes one: the model's own, or the one its options pick (Sounds)
    const { version, ...rest } = options
    if (m.kie === 'suno' && VERSIONED.has(action)) input.model = version ?? m.suno
    const sent = Object.fromEntries(Object.entries({ ...input, ...rest }).filter(([, v]) => v !== undefined && v !== null))
    if (SYNC.has(action)) {
      const d = await submit(name, sent, progress)
      if (d?.code != null && d.code !== 200) throw new Error(`Kie ${name}: ${d.code} ${d.msg ?? ''}`.trim())
      return { task_id: null, files: [], data: d?.data ?? d ?? {}, tracks: null, texts: [], cost: null }
    }
    // one's own voice for Suno (2026-11-01, Kie's docs and a real run): the validation phrase stays « generating » until
    // the recording comes, its phrase in resultJson.data.verify_phrase_text; create-voice answers at once and the voice
    // is ready when the phrase's task turns « success » (« fail »: not the same voice). Its id is the phrase task's
    if (action === 'phrase') {
      const r = await record(await create(name, sent, progress), progress, res => typeof res?.data?.verify_phrase_text === 'string')
      return { task_id: r.id, files: [], data: { phrase: r.result.data.verify_phrase_text, ...r.result.data }, tracks: null, texts: [], cost: null }
    }
    if (action === 'voice') {
      await create(name, sent, progress)
      try { await record(input.task_id, progress) } catch (e) { throw new Error(`Suno did not hear the same voice in that recording: sing the phrase again, or ask another one (${e.message})`) }
      return { task_id: input.task_id, files: [], data: { voice_id: input.task_id }, tracks: null, texts: [], cost: null }
    }
    const r = await record(await create(name, sent, progress), progress)
    return { task_id: r.id, ...made(r), cost: r.cost }
  },

  async balance() {
    const credits = (await get('/api/v1/chat/credit')).data
    return { unit: 'usd', credits, account_left: Math.round(credits * USD * 100) / 100, key_left: null, key_limit: null, month: null }
  },
}
