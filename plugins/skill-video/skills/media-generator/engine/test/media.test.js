import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { startFake } from './fake-api.js'
import { OWN_MODELS } from '../providers/elevenlabs.js'

// the CLI and the dashboard's server on a throwaway folder, against the fake OpenRouter and ElevenLabs
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'media-gen-'))
const engine = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'media.mjs')
const fake = await startFake(home)
// OpenRouter's catalog checked a moment ago, adding nothing: only its own test reads the fake's
const catalogFile = path.join(home, 'catalog.json')
// OpenRouter as the router (Kie is the default, whatever keys are set)
fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ router: { active: 'openrouter' } }))
fs.writeFileSync(catalogFile, JSON.stringify({ at: new Date().toISOString(), image: [], video: [], speech: [] }))
const env = { ...process.env, MEDIA_GENERATOR_DIR: home, MEDIA_GENERATOR_MODELS: path.join(path.dirname(engine), 'test', 'models.json'), MEDIA_GENERATOR_CATALOG: catalogFile, OPENROUTER_BASE: `${fake.base}/api/v1`, OPENROUTER_API_KEY: 'k-test', OPENROUTER_MANAGEMENT_KEY: 'k-mgmt',
  // no Kie key: OpenRouter's models only
  KIE_API_KEY: '',
  ELEVENLABS_BASE: `${fake.base}/el`, ELEVENLABS_API_KEY: 'k-el', MEDIA_GENERATOR_POLL: '20',
  // the fake cloudflared first, and the fake public DNS
  PATH: `${fake.bin}${path.delimiter}${process.env.PATH}`, MEDIA_GENERATOR_DOH: `${fake.base}/dns-query` }
// asynchronous: the fake server answers in this very process
const cliWith = (e, ...argv) => new Promise(ok => {
  const c = spawn(process.execPath, [engine, ...argv], { cwd: home, env: e })
  let out = '', err = ''
  c.stdout.on('data', d => (out += d))
  c.stderr.on('data', d => (err += d))
  c.on('close', code => ok({ code, out, err }))
})
const cli = (...argv) => cliWith(env, ...argv)
const at = (...p) => path.join(home, ...p)
const ledger = () => fs.readFileSync(at('ledger.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
const sent = route => fake.calls.filter(c => c.path === route).at(-1)
const media = () => (fs.existsSync(at('media')) ? fs.readdirSync(at('media')) : [])
const probe = f => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', f], { encoding: 'utf8' }))
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=64x64', '-frames:v', '1', at('a.png')])
// an Element of images takes 2 at least: a second view, a third to drop one
for (const [c, f] of [['green', 'b.png'], ['red', 'c.png']]) execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=${c}:s=64x64`, '-frames:v', '1', at(f)])
const two = () => [at('a.png'), at('b.png')]
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=3', '-f', 'lavfi', '-i', 'sine=d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-shortest', at('talk.mp4')])
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', at('long.mp4')])
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=d=2', at('voice.mp3')])
test.after(() => { fake.close(); fs.rmSync(home, { recursive: true, force: true }) })

test('the catalogs: tools from the engine, models from its own list in one shape, the catalog not read again within a day', async () => {
  const t = await cli('tools', 'video', '--search', 'dolly')
  assert.match(t.out, /video dolly-zoom-in \(create, Camera\)/)
  assert.match(t.out, /--field speed=slow\|steady\|fast/)
  // words that match nothing as written: by their stems, the best match first
  assert.match((await cli('tools', 'audio', '--search', 'transcription')).out, /^audio transcribe /)
  assert.match((await cli('tools', 'audio', '--search', 'background music')).out, /^audio music /)
  const m = await cli('models', 'video')
  assert.match(m.out, /openrouter:fake\/vid {2}Fake: Video {2}\[5–10 s, 720p\/1080p, first_frame\+last_frame, audio, 3 refs, options negative_prompt cfg_scale\]/)
  assert.ok(!fake.calls.some(c => c.path.includes('models')), 'no catalog request')
})

// OpenRouter's catalog adds the models the list lacks, in its shape; the list wins for the ones it has
test('OpenRouter\'s catalog: new models added once a day, the list kept for its own, a failure leaves the list', async () => {
  const file = path.join(home, 'catalog-fresh.json'), e = { ...env, MEDIA_GENERATOR_CATALOG: file }, asked = () => fake.calls.filter(c => c.path.includes('/models')).length
  const before = asked()
  const v = await cliWith(e, 'models', 'video', '--refresh')
  assert.match(v.err, /4 new models from OpenRouter's catalog: NewLab: New Image, NewLab: New Video, NewLab: New Edit, NewLab: New Voice/)
  assert.match(v.out, /openrouter:fake\/new-vid {2}NewLab: New Video {2}\[3–5 s, 480p\/720p, first_frame\] {2}new, from the catalog, \$0\.015 for 3 s at 480p/)
  assert.match(v.out, /openrouter:fake\/vid {2}Fake: Video {2}\[5–10 s/, 'the list wins for a model it has')
  assert.match(v.out, /openrouter:fake\/new-edit {2}NewLab: New Edit {2}\[edit\]/, 'no length of its own: it takes a video')
  assert.match(v.out, /plus 2 new from its catalog/)
  const c = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.deepEqual(c.image.map(m => m.id), ['fake/new-img'], 'the unserved one waits')
  // (the day it first showed: Settings lists the newest first)
  assert.equal(c.image[0].since, c.at)
  assert.deepEqual({ ...c.image[0], since: undefined }, { since: undefined, id: 'fake/new-img', lab: 'NewLab', name: 'New Image', role: 'both', resolutions: ['1K', '4K', '8K'], aspect_ratios: ['9:16', '1:1', '16:9', 'auto'], max_images: 4, references: 6, quality: null, background: null, seed: true, options: [],
    pricing: [[{ billable: 'output_image', unit: 'image', cost_usd: 0.05 }, { billable: 'output_image', unit: 'image', cost_usd: 0.2, variant: '4k' }]] })
  assert.deepEqual(c.speech.map(m => [m.id, m.voices]), [['fake/new-tts', ['ava', 'max']]])
  // within the day: the cache, no request; a new model runs like the list's
  const n = asked()
  assert.match((await cliWith(e, 'models', 'image')).out, /openrouter:fake\/new-img .*new, from the catalog, \$0\.05 an image/)
  assert.equal(asked(), n, 'the cached catalog')
  assert.match((await cliWith(e, 'image', '--prompt', 'a fox', '--model', 'fake/new-img', '--estimate')).out, /0\.05/)
  // forced: read again, nothing new this time; down: forced says why, unforced keeps the cached one
  assert.match((await cliWith(e, 'models', 'speech', '--refresh')).err, /nothing new/)
  assert.ok(asked() > n)
  fake.catalog.down = true
  try {
    const down = await cliWith(e, 'models', 'video', '--refresh')
    assert.notEqual(down.code, 0)
    assert.match(down.err, /catalog could not be read: .*503/)
    fs.writeFileSync(file, JSON.stringify({ ...c, at: '2026-01-01T00:00:00Z' }))
    assert.match((await cliWith(e, 'models', 'video')).out, /fake\/new-vid/, 'an old catalog when the new cannot be read')
    fs.rmSync(file)
    const none = await cliWith(e, 'models', 'video')
    assert.equal(none.code, 0)
    assert.doesNotMatch(none.out, /new-vid/)
  } finally { fake.catalog.down = false }
  assert.ok(asked() > before)
})

// the list is edited by hand: each model keeps its kind's keys, in order, and its lists sorted
test('the shipped model list is normalized', () => {
  const list = JSON.parse(fs.readFileSync(path.join(path.dirname(engine), 'providers', 'openrouter-models.json'), 'utf8'))
  const keys = {
    image: ['id', 'lab', 'name', 'role', 'resolutions', 'aspect_ratios', 'max_images', 'references', 'quality', 'background', 'seed', 'pricing'],
    video: ['id', 'lab', 'name', 'role', 'resolutions', 'aspect_ratios', 'durations', 'frames', 'references', 'sound', 'seed', 'upscale', 'min_pixels', 'pricing'],
    speech: ['id', 'lab', 'name', 'role', 'voices', 'pricing'],
  }
  const roles = { image: ['create', 'both', 'edit'], video: ['generate', 'edit', 'upscale', 'avatar'], speech: ['speech', 'music'] }
  const RES = ['360p', '432p', '480p', '540p', '720p', '768p', '1080p', '1440p', '512', '768', '1K', '1.5K', '2K', '2.5K', '3.5K', '4K', '8K']
  const ratio = r => (r === 'auto' ? Infinity : r.split(':').reduce((a, b) => a / b))
  const sorted = (l, by) => assert.deepEqual(l, l.toSorted((a, b) => by(a) - by(b)))
  for (const kind of Object.keys(keys)) {
    assert.ok(list[kind].length > 0, kind)
    for (const m of list[kind]) {
      // its provider's slug, its own settings and the ones it leaves out, when it has some, before its prices
      // (a video model's tasks: what OpenRouter's task asks of it, generate, edit, extend)
      assert.deepEqual(Object.keys(m).filter(k => !['slug', 'audio_param', 'options', 'skip', 'tasks'].includes(k) && !(kind === 'speech' && k === 'seed')), keys[kind], m.id)
      assert.deepEqual(Object.keys(m).slice(-1), ['pricing'], m.id)
      assert.ok(roles[kind].includes(m.role), `${m.id}: role ${m.role}`)
      if (m.resolutions) (assert.ok(m.resolutions.every(r => RES.includes(r)), `${m.id}: ${m.resolutions}`), sorted(m.resolutions, r => RES.indexOf(r)))
      if (m.aspect_ratios) sorted(m.aspect_ratios, ratio)
      if (m.durations) sorted(m.durations, d => d)
      // reference images apart from the frames: a count, or null when unknown (no cap)
      if (kind === 'video') assert.ok(m.references === null || Number.isInteger(m.references), `${m.id}: references ${m.references}`)
    }
    assert.equal(new Set(list[kind].map(m => m.id)).size, list[kind].length, `${kind}: an id twice`)
  }
})

test('an image: the estimate and exit 2 before the yes, nothing made; then the image, its real cost in the ledger', async () => {
  const no = await cli('image', '--prompt', 'a red fox', '--model', 'fake/img')
  assert.equal(no.code, 2)
  assert.equal(JSON.parse(no.out.trim()).estimate.amount, 0.04)
  assert.match(no.err, /then --spend 0.04/)
  assert.deepEqual(media(), [])
  const r = await cli('image', '--prompt', 'a red fox', '--model', 'fake/img', '--in', `references=${at('a.png')}`, '--spend', '0.04')
  assert.equal(r.code, 0, r.err)
  assert.match(r.out, /cost: \$0\.039\n/)
  const body = sent('/api/v1/images').body
  assert.equal(body.prompt, 'a red fox')
  assert.equal(body.input_references.length, 1)
  assert.match(body.input_references[0].image_url.url, /^data:image\/png;base64,/)
  assert.ok(!('aspect_ratio' in body), 'an edit keeps its image\'s ratio')
  const [line] = ledger()
  assert.deepEqual([line.provider, line.model, line.unit, line.estimate, line.actual, line.actual_known, line.by, line.status], ['openrouter', 'fake/img', 'usd', 0.04, 0.039, true, 'agent', 'done'])
  const [id] = media()
  assert.ok(fs.existsSync(at('media', id, 'out-1.png')))
  assert.ok(fs.existsSync(at('media', id, 'in-references-1.png')), 'the inputs are copied in for a remix')
  // a job and a ledger line of skill-video 1.49 and before say by: 'claude': the engine reads them as 'agent'
  const old = f => fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/"by": ?"agent"/g, '"by": "claude"'))
  old(at('media', id, 'job.json'))
  old(at('ledger.jsonl'))
  assert.equal(JSON.parse((await cli('jobs', id)).out).by, 'agent')
  assert.match((await cli('credits')).out, / · agent\n/)
})

test('a tool: its template filled from the fields, its inputs sent in order', async () => {
  const r = await cli('image', '--tool', 'face-swap', '--model', 'openrouter:fake/img', '--in', `image=${at('a.png')}`, '--in', `face=${at('a.png')}`, '--spend', '1')
  assert.equal(r.code, 0, r.err)
  const body = sent('/api/v1/images').body
  assert.match(body.prompt, /^Replace the face of the person in the first image with the face of the person in the second image\./)
  assert.equal(body.input_references.length, 2)
  const miss = await cli('image', '--tool', 'face-swap', '--model', 'fake/img', '--in', `image=${at('a.png')}`)
  assert.match(miss.err, /Face swap needs face \(--in face=<file>\)/)
  // an @Element brings its images
  assert.match((await cli('elements', 'add', 'Lulu', at('a.png'))).err, /an Element takes 2 images at least, @Lulu would have 1: add a second one/)
  assert.match((await cli('elements', 'add', 'Lulu', ...two())).out, /@Lulu: other, 2 images$/m)
  // a name Windows cannot give a folder is refused on every OS: the folder must open everywhere
  assert.match((await cli('elements', 'add', 'Nul', ...two())).err, /an Element's name is letters, digits, - and _/)
  const e = await cli('image', '--prompt', '@Lulu in a café', '--model', 'fake/img', '--estimate')
  assert.equal(JSON.parse(e.out).prompt, 'Lulu (shown in images 1 to 2) in a café')
  // the user's words are optional on a tool with its own prompt, needed on Custom and Custom edit (only a style is not enough)
  assert.equal((await cli('image', '--tool', 'relight', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--estimate')).code, 0)
  for (const argv of [['--tool', 'free-edit', '--in', `image=${at('a.png')}`], ['--field', 'style=Watercolor']])
    assert.match((await cli('image', ...argv, '--model', 'fake/img', '--estimate')).err, /write a prompt \(--prompt "…"\): Custom has no prompt of its own/)
})

test('Elements: typed, from files or results; an @name says what it is and where its images are, never a style', async () => {
  const est = async (...argv) => JSON.parse((await cli(...argv, '--estimate')).out)
  const bad = await cli('elements', 'add', 'Mo', at('a.png'), '--type', 'hero')
  assert.match(bad.err, /the types are character, outfit, object, location, pose, brand, voice, singer, other/)
  assert.match((await cli('elements', 'add', 'Mo', at('a.png'), '--type', 'character')).err, /make another view from it with character \(media\.mjs image --tool character --in references=<its image>/)
  assert.match((await cli('elements', 'add', 'Mo', ...two(), '--type', 'character', '--words', 'a tall man, grey beard')).out, /^@Mo: character, 2 images · a tall man, grey beard$/m)
  // a result joins it by its generation's id; the same file twice is kept once
  // the job just made, told from the ones before (two made in the same second sort by their random end)
  const made = async (...argv) => { const before = media(); await cli(...argv); return media().find(d => !before.includes(d)) }
  const jacket = await made('image', '--prompt', 'a jacket', '--model', 'fake/img', '--spend', '1')
  assert.match((await cli('elements', 'add', 'Veste', at('b.png'), '--type', 'outfit', '--from', jacket)).out, /^@Veste: outfit, 2 images$/m)
  assert.match((await cli('elements', 'add', 'Veste', '--from', jacket)).out, /^@Veste: outfit, 2 images$/m)
  assert.ok(fs.existsSync(at('elements', 'Veste', `${jacket}-out-1.png`)))
  // two results, both out-1.png of their job, are two images
  const back = await made('image', '--prompt', 'a jacket, back view', '--model', 'fake/img', '--spend', '1')
  assert.match((await cli('elements', 'add', 'Duo', '--type', 'outfit', '--from', `${jacket},${back}`)).out, /^@Duo: outfit, 2 images$/m)
  await cli('elements', 'remove', 'Duo')
  assert.match((await cli('elements', 'add', 'Acme', ...two(), '--type', 'brand', '--colors', '#0E2A47, #F2B134', '--font', 'Inter')).out, /^@Acme: brand, 2 images · #0E2A47 #F2B134$/m)
  // in the prompt, after the tool's own images, each once; a style of the Library too; an unknown name stays
  await cli('styles', 'add', 'Ink', at('a.png'), '--words', 'thick brush ink')
  const r = await est('image', '--tool', 'free-edit', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--prompt', '@Mo wears @Veste, @Acme on the wall, by @nobody. @Mo smiles')
  assert.equal(r.prompt, 'Edit the first image: Mo (the character in images 2 to 3, a tall man, grey beard) wears Veste (the outfit in images 4 to 5), '
    + 'Acme (the brand in images 6 to 7: its logo reproduced exactly, its colors #0E2A47, #F2B134, the typeface Inter) on the wall, by @nobody. Mo smiles. Keep everything else identical.')
  // a style is picked in a Style field, never cited
  assert.equal((await est('image', '--model', 'fake/img', '--prompt', 'a fox in @Ink')).prompt, 'a fox in @Ink')
  // the model's count holds them too (@Lulu made here too: this test runs alone as well)
  await cli('elements', 'add', 'Lulu', ...two())
  assert.match((await cli('image', '--tool', 'free-edit', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--prompt', '@Mo @Veste @Acme @Lulu', '--estimate')).err, /Fake: Image takes 8 reference images, this asks for 9/)
  // a video model counts its reference images apart from its frames
  assert.match((await est('video', '--model', 'fake/vid', '--prompt', '@Mo runs')).prompt, /^Mo \(the character in reference images 1 to 2, a tall man, grey beard\) runs/)
  // set changes one, show tells all, a voice holds clips and is never cited in words
  assert.match((await cli('elements', 'set', 'Mo', '--type', 'pose')).out, /^@Mo: pose, 2 images · a tall man, grey beard$/m)
  assert.match((await cli('elements', 'set', 'Nope', '--words', 'x')).err, /no Element @Nope/)
  assert.deepEqual(JSON.parse((await cli('elements', 'show', 'Acme')).out).colors, ['#0E2A47', '#F2B134'])
  assert.match((await cli('elements', 'add', 'Narr', at('a.png'), '--type', 'voice')).err, /a.png is not a sound: a voice takes clips/)
  assert.match((await cli('elements', 'add', 'Narr', at('voice.mp3'), '--type', 'voice', '--words', 'warm and slow')).out, /^@Narr: voice, 1 clip · warm and slow$/m)
  assert.equal((await est('image', '--model', 'fake/img', '--prompt', 'hello @Narr')).prompt, 'hello @Narr')
  // a voice of the Library speaks: its clips cloned, its words as the instructions
  const v = await cli('audio', '--model', 'fake/tts', '--prompt', 'Bonjour @Narr', '--voice', '@Narr', '--spend', '1')
  assert.equal(v.code, 0, v.err)
  const body = sent('/api/v1/audio/speech').body
  assert.deepEqual([body.input, body.voice, body.instructions, body.input_references.length], ['Bonjour @Narr', undefined, 'warm and slow', 1])
  assert.match((await cli('audio', '--model', 'fake/tts', '--prompt', 'x', '--voice', '@Mo', '--estimate')).err, /no voice @Mo in the Library/)
  for (const n of ['Mo', 'Veste', 'Acme', 'Narr']) await cli('elements', 'remove', n)
  await cli('styles', 'remove', 'Ink')
})

test('References: one job a sheet at its own ratio, priced together; the next sheets wait for the first and match its image', async () => {
  const est = async (...argv) => JSON.parse((await cli(...argv, '--estimate')).out)
  assert.match((await cli('image', '--tool', 'character', '--model', 'fake/img', '--estimate')).err, /Character references: describe it \(--field who="…"\) or add photos \(--in references=<file>\)/)
  assert.match((await cli('image', '--tool', 'character', '--model', 'fake/img', '--field', 'who=a fox', '--field', 'sheets=Nothing', '--estimate')).err, /pick one sheet or more \(--field sheets="Body turnaround, Face close-up, Expressions"\)/)
  const e = await est('image', '--tool', 'character', '--model', 'fake/img', '--field', 'who=a red fox in a green coat')
  assert.equal(e.estimate.amount, 0.08)
  assert.match(e.prompt, /^Character reference sheet: the same character four times side by side, .+\. The character: a red fox in a green coat\. Plain light gray studio background/)
  const no = await cli('image', '--tool', 'character', '--model', 'fake/img', '--field', 'who=a red fox in a green coat', '--spend', '0.04')
  assert.equal(no.code, 2)
  const before = new Set(media())
  const r = await cli('image', '--tool', 'character', '--model', 'fake/img', '--field', 'who=a red fox in a green coat', '--in', `references=${at('a.png')}`, '--spend', '0.08')
  assert.equal(r.code, 0, r.err)
  const [a, b] = media().filter(d => !before.has(d)).sort().map(d => JSON.parse(fs.readFileSync(at('media', d, 'job.json'), 'utf8')))
    .sort((x, y) => (x.after ? 1 : 0) - (y.after ? 1 : 0))
  assert.deepEqual([a.status, a.spec.fields.sheets, a.spec.params.aspect_ratio, a.after], ['done', 'Body turnaround', '16:9', undefined])
  assert.deepEqual([b.status, b.spec.fields.sheets, b.spec.params.aspect_ratio, b.after, b.spec.inputs.sheet], ['done', 'Face close-up', '1:1', a.id, ['in-sheet-1.png']])
  assert.ok(fs.existsSync(at('media', b.id, 'in-sheet-1.png')))
  assert.match(b.prompt, /The character is the person in the first image: .+ Keep everything exactly as in the second image, a sheet of the same set/)
  const last = sent('/api/v1/images').body
  assert.deepEqual([last.aspect_ratio, last.input_references.length], ['1:1', 2])
  // the face alone again (a remix): the first sheet as its input, no wait
  const one = await est('image', '--tool', 'character', '--model', 'fake/img', '--field', 'who=a red fox', '--field', 'sheets=Face close-up', '--in', `sheet=${at('media', b.id, 'in-sheet-1.png')}`)
  assert.deepEqual([one.estimate.amount, /Keep everything exactly as in the first image/.test(one.prompt)], [0.04, true])
})

test('an unknown price needs its own yes; a refused payment (402) fails with exit 3, logged at no cost', async () => {
  const u = await cli('image', '--prompt', 'x', '--model', 'fake/noprice', '--spend', '5')
  assert.equal(u.code, 2)
  assert.match(u.err, /unknown cost, the user's yes then --accept-unknown/)
  assert.equal((await cli('image', '--prompt', 'x', '--model', 'fake/noprice', '--accept-unknown')).code, 0)
  const b = await cli('image', '--prompt', 'x', '--model', 'fake/broke', '--spend', '0.04')
  assert.equal(b.code, 3)
  assert.match(b.err, /402 \(no credits left on OpenRouter, or held by videos still running: wait for them to end\)/)
  const last = ledger().at(-1)
  assert.deepEqual([last.status, last.actual], ['failed', 0])
})

test('the monthly cap and the threshold: none by default; a cap stops even a --spend, --force passes', async () => {
  assert.match((await cli('setup')).out, /openrouter: threshold not set · cap not set/)
  await cli('setup', 'set', 'openrouter.cap=0.1')
  const c = await cli('image', '--prompt', 'x', '--model', 'fake/img', '--spend', '0.04')
  assert.equal(c.code, 2)
  assert.match(c.err, /over this month's cap/)
  assert.equal((await cli('image', '--prompt', 'x', '--model', 'fake/img', '--spend', '0.04', '--force')).code, 0)
  await cli('setup', 'set', 'openrouter.cap=none')
  assert.match((await cli('setup', 'set', 'openrouter.cap=lots')).err, /is a number, or none/)
})

test('default models: a tool\'s own, then its use\'s, then its kind\'s, each only where it fits; --model first; tools says it', async () => {
  const picked = async (...argv) => JSON.stringify(JSON.parse((await cli('image', '--prompt', 'a fox', '--estimate', ...argv)).out.trim()).model)
  assert.match((await cli('setup', 'set', 'defaults.image:music=fake/img')).err, /defaults\.<kind>:<use> \(image: create, edit/)
  assert.match((await cli('setup', 'set', 'defaults.image/nope=fake/img')).err, /defaults\.<kind>\/<tool>/)
  // a video model fits no image tool: the next one down is taken
  await cli('setup', 'set', 'defaults.image=openrouter:fake/broke', 'defaults.image:create=openrouter:fake/noprice', 'defaults.image/free=openrouter:fake/vid')
  assert.match(await picked(), /fake\/noprice/)
  await cli('setup', 'set', 'defaults.image/free=openrouter:fake/img')
  assert.match(await picked(), /fake\/img/)
  assert.match(await picked('--model', 'fake/broke'), /fake\/broke/)
  assert.match((await cli('tools', 'image', '--search', 'custom')).out, /default: fake\/img \(the user's setting/)
  await cli('setup', 'set', 'defaults.image/free=none', 'defaults.image:create=none')
  assert.match(await picked(), /fake\/broke/)
  await cli('setup', 'set', 'defaults.image=none')
  const s = JSON.parse(fs.readFileSync(at('settings.json'), 'utf8'))
  assert.deepEqual(s.defaults, { image: null, video: null, audio: null })
})

test('a video: a job submitted with its frames and settings (the ratio of its image), polled, downloaded; the cost the router reports', async () => {
  const r = await cli('video', '--tool', 'dolly-zoom-in', '--model', 'fake/vid', '--in', `first_frame=${at('a.png')}`, '--field', 'subject=the dancer', '--duration', '10', '--sound', 'off', '--spend', '1')
  assert.equal(r.code, 0, r.err)
  const body = sent('/api/v1/videos').body
  assert.match(body.prompt, /^Dolly zoom \(vertigo effect\) on the dancer: the camera dollies in at a steady pace/)
  assert.deepEqual([body.duration, body.generate_audio, body.resolution, body.aspect_ratio, body.frame_images[0].frame_type], [10, false, '1080p', '1:1', 'first_frame'])
  assert.match(r.out, /rendering on Fake: Video/)
  const line = ledger().at(-1)
  assert.deepEqual([line.estimate, line.actual], [1, 0.6])
  const id = media().find(d => d.includes('dolly'))
  assert.ok(probe(at('media', id, 'out.mp4')).streams.some(s => s.codec_type === 'video'))
  // the model's own settings go under its provider's slug; an image's at the top level
  assert.match((await cli('video', '--model', 'fake/vid', '--prompt', 'x', '--option', 'cfg_scale=2', '--estimate')).err, /Prompt adherence \(cfg_scale\) is a number from 0 to 1/)
  assert.equal((await cli('video', '--model', 'fake/vid', '--prompt', 'a fox', '--option', 'negative_prompt=blur', '--option', 'cfg_scale=0.3', '--spend', '1')).code, 0)
  assert.deepEqual(sent('/api/v1/videos').body.provider, { options: { fakelab: { parameters: { negative_prompt: 'blur', cfg_scale: 0.3 } } } })
  assert.equal((await cli('image', '--model', 'fake/img', '--prompt', 'a fox', '--option', 'output_format=webp', '--option', 'output_compression=80', '--spend', '1')).code, 0)
  assert.deepEqual([sent('/api/v1/images').body.output_format, sent('/api/v1/images').body.output_compression], ['webp', 80])
})

test('talking avatar: the photo goes as a reference (the model takes no frame), the voice by the tunnel, its length the voice\'s', async () => {
  const r = await cli('video', '--tool', 'talking-avatar', '--model', 'fake/avatar-iv', '--in', `first_frame=${at('a.png')}`, '--in', `audio=${at('talk.mp4')}`, '--spend', '0.15')
  assert.equal(r.code, 0, r.err)
  const body = sent('/api/v1/videos').body
  assert.ok(!('frame_images' in body))
  assert.deepEqual([body.input_references[0].type, body.input_references[1].type, body.aspect_ratio], ['image_url', 'audio_url', undefined])
  assert.match(body.input_references[0].image_url.url, /^data:image\/png;base64,/)
  assert.match(body.input_references[1].audio_url.url, /^https:\/\/fake-\d+\.trycloudflare\.com\/[0-9a-f]{32}\/1\.mp4$/)
  assert.equal(body.prompt, 'The person speaks the audio, natural lip-sync and facial expressions.', 'an empty field leaves no ",."')
  assert.equal(ledger().at(-1).estimate, 0.15)
})

test('upscale: the video by a tunnel open for the job only, served whole with its type; creativity and factor as the numbers the router takes', async () => {
  const r = await cli('video', '--tool', 'upscale', '--model', 'fake/flux-video-upscale', '--in', `video=${at('talk.mp4')}`, '--field', 'creativity=creative', '--field', 'factor=1.5', '--spend', '1')
  assert.equal(r.code, 0, r.err)
  const body = sent('/api/v1/videos').body
  assert.deepEqual([body.creativity, body.upscale_factor, body.prompt], [1, 1.5, undefined])
  assert.match(body.input_references[0].video_url.url, /^https:\/\/fake-\d+\.trycloudflare\.com\/[0-9a-f]{32}\/1\.mp4$/)
  const got = fake.fetched.at(-1), size = fs.statSync(at('talk.mp4')).size
  assert.deepEqual([got.head, got.type, got.length, got.bytes], [200, 'video/mp4', size, size])
  // submitted once the tunnel's name answered on the public DNS, closed once the job ended
  const order = fake.calls.map(c => c.path.split('?')[0])
  assert.ok(order.lastIndexOf('/dns-query') < order.lastIndexOf('/api/v1/videos'))
  assert.match(r.out, /opening a tunnel for Fake: Upscale to fetch the video…[\s\S]*submitted[\s\S]*tunnel closed/)
  assert.equal(await fetch(`http://127.0.0.1:${got.port}/`).then(() => 'open', () => 'closed'), 'closed')
  // without cloudflared: what to install, nothing sent
  const tools = fs.mkdtempSync(path.join(os.tmpdir(), 'no-cloudflared-'))
  for (const t of ['ffmpeg', 'ffprobe']) fs.symlinkSync(execFileSync('which', [t], { encoding: 'utf8' }).trim(), path.join(tools, t))
  const before = fake.calls.filter(c => c.path === '/api/v1/videos').length
  const no = await cliWith({ ...env, PATH: `${tools}${path.delimiter}/usr/bin${path.delimiter}/bin` }, 'video', '--tool', 'upscale', '--model', 'fake/flux-video-upscale', '--in', `video=${at('talk.mp4')}`, '--spend', '1')
  assert.equal(no.code, 1)
  assert.match(no.err, /through a Cloudflare tunnel: (brew install cloudflared|winget install Cloudflare\.cloudflared|https:\/\/github\.com\/cloudflare\/cloudflared\/releases\/latest) \(no account\)/, "this OS's install command")
  assert.equal(fake.calls.filter(c => c.path === '/api/v1/videos').length, before)
  assert.ok(!ledger().some(l => l.status === 'failed' && l.tool === 'upscale'), 'stopped before the yes: no job, no ledger line')
})

test('extend: the last frame starts the new shot, joined after the source; reframe: local, free, the new ratio', async () => {
  const e = await cli('video', '--tool', 'extend', '--model', 'fake/vid', '--in', `video=${at('talk.mp4')}`, '--field', 'next=she walks away', '--spend', '1')
  assert.equal(e.code, 0, e.err)
  assert.deepEqual([sent('/api/v1/videos').body.frame_images[0].frame_type, sent('/api/v1/videos').body.aspect_ratio], ['first_frame', '16:9'])
  const id = media().filter(d => d.includes('extend')).at(-1)
  assert.ok(+probe(at('media', id, 'extended.mp4')).format.duration > 4.5)
  const f = await cli('video', '--tool', 'reframe', '--in', `video=${at('talk.mp4')}`, '--field', 'ratio=1:1', '--field', 'focus=0.2')
  assert.equal(f.code, 0, f.err)
  const v = probe(at('media', media().find(d => d.includes('reframe')), 'out.mp4')).streams.find(s => s.codec_type === 'video')
  assert.equal(v.width, v.height)
  assert.ok(!ledger().some(l => l.tool === 'reframe'), 'nothing to log for a free local tool')
})

test('rich fields: an Auto option leaves nothing in the prompt, a label stands for its value, the moves come in order', async () => {
  const est = async (...argv) => JSON.parse((await cli(...argv, '--estimate')).out)
  const a = await est('image', '--tool', 'cinematic-camera', '--model', 'fake/img', '--prompt', 'a man', '--field', 'body=Auto', '--field', 'lens=Auto', '--field', 'shot=close-up')
  assert.equal(a.prompt, 'a man. 35mm focal length, f/2.8: matching depth of field, perspective and lens rendering. close-up. A cinematic, photorealistic film still.')
  const v = await est('video', '--tool', 'cinematic-camera', '--model', 'fake/vid', '--prompt', 'a dancer', '--field', 'movement=dolly in, then pan left', '--field', 'tempo=Calm')
  assert.match(v.prompt, /^a dancer\. Shot on ARRI Alexa 35, Cooke S4 spherical prime lens, 35mm focal length, f\/2\.8\. Camera: dolly in, then pan left\. calm, slow pacing\. Cinematic/)
  const f = await cli('video', '--tool', 'cinematic-camera', '--model', 'fake/vid', '--prompt', 'a dancer', '--in', `first_frame=${at('a.png')}`, '--in', `last_frame=${at('a.png')}`, '--spend', '1')
  assert.equal(f.code, 0, f.err)
  assert.deepEqual(sent('/api/v1/videos').body.frame_images.map(i => i.frame_type), ['first_frame', 'last_frame'])
  const r = await est('video', '--tool', 'relight-atmosphere', '--model', 'fake/vid', '--in', `video=${at('talk.mp4')}`, '--field', 'light=silhouette')
  assert.match(r.prompt, /^Relight the video: a strong bright backlight behind the subject, the subject reads as a dark silhouette/)
  const t = await cli('tools', 'video', '--search', 'cinematic')
  assert.match(t.out, /--field movement="<one>, then <another>" \(Static shot\|Dolly in\|/i)
  assert.match(t.out, /--field body=Auto\|ARRI Alexa 35\|/)
})

// the styles are edited by hand: each keeps its keys, a group of the gallery, a palette for its card
// a shipped list's presets as the tools give them: each with its sample, tools/previews/<list>/<its label>.<ext>
const sampled = (options, list, ext) => options.map(({ preview, ...o }) => {
  const slug = o.label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  assert.equal(preview, `/previews/${list}/${slug}.${ext}`, `${o.label}: its sample`)
  assert.ok(fs.statSync(path.join(path.dirname(engine), 'tools', 'previews', list, `${slug}.${ext}`)).size > 1000, `${o.label}: its sample's file`)
  return o
})

test('the shipped styles: one list for the Restyle tools and Custom, each with its group, its line, its palette and its sample image', async () => {
  const styles = JSON.parse(fs.readFileSync(path.join(path.dirname(engine), 'tools', 'styles.json'), 'utf8'))
  const groups = ['2D animation', '3D', 'Handmade', 'Painting & illustration', 'Pixel & retro', 'Photographic', 'Graphic']
  for (const s of styles) {
    assert.deepEqual(Object.keys(s), ['value', 'label', 'group', 'note', 'swatch'], s.label)
    assert.ok(groups.includes(s.group), `${s.label}: group ${s.group}`)
    assert.ok(s.swatch.length >= 3 && s.swatch.every(c => /^#[0-9a-f]{6}$/.test(c)), `${s.label}: swatch`)
    // a value is never taken for the name of a Library style
    assert.ok(!/^[\w-]+$/.test(s.value), s.label)
  }
  assert.equal(new Set(styles.map(s => s.label.toLowerCase())).size, styles.length, 'a label twice')
  for (const kind of ['image', 'video']) {
    const tools = JSON.parse((await cli('tools', kind, '--json')).out)
    for (const id of ['restyle', 'free']) assert.deepEqual(sampled(tools.find(t => t.id === id).fields.find(f => f.key === 'style').options, 'styles', 'webp'), styles, `${kind} ${id}`)
  }
})

// the sound styles too: each list in the Style fields of its tools, a family each (music, voice, sound)
test('the shipped sound styles: music, voice and sound, each in its tools\' Style fields, with its group, its line, its palette and its sample; a voice style is the voice\'s instructions, a music one goes after a description', async () => {
  const tools = JSON.parse((await cli('tools', 'audio', '--json')).out)
  const uses = { music: ['music', 'create-singer', 'extend-music', 'cover', 'add-vocals', 'add-instrumental', 'replace-section', 'mashup'], voice: ['voice'], sound: ['sound-effect'] }
  for (const [family, ids] of Object.entries(uses)) {
    const list = JSON.parse(fs.readFileSync(path.join(path.dirname(engine), 'tools', `${family}-styles.json`), 'utf8'))
    for (const s of list) {
      // a voice's: its ElevenLabs audio tags too
      assert.deepEqual(Object.keys(s), family === 'voice' ? ['value', 'label', 'tags', 'group', 'note', 'swatch'] : ['value', 'label', 'group', 'note', 'swatch'], s.label)
      if (family === 'voice') assert.match(s.tags, /^(\[[a-z ]+\] ?)+$/, s.label)
      assert.ok(s.swatch.length >= 3 && s.swatch.every(c => /^#[0-9a-f]{6}$/.test(c)), `${s.label}: swatch`)
      assert.ok(!/^[\w-]+$/.test(s.value), s.label)
    }
    assert.equal(new Set(list.map(s => s.label.toLowerCase())).size, list.length, `${family}: a label twice`)
    for (const id of ids) assert.deepEqual(tools.find(t => t.id === id).fields.filter(f => f.type === 'style').map(f => [f.for, sampled(f.options, `${family}-styles`, 'm4a')]), [[family, list]], id)
  }
  const v = await cli('audio', '--model', 'fake/tts', '--prompt', 'Bonjour', '--field', 'instructions=ASMR whisper', '--spend', '1')
  assert.equal(v.code, 0, v.err)
  assert.match(sent('/api/v1/audio/speech').body.instructions, /^a soft ASMR whisper: very close/)
  const l = await cli('audio', '--tool', 'music', '--model', 'fake/lyria', '--field', 'description=a road trip', '--field', 'style=Lo-fi hip-hop', '--spend', '0.04')
  assert.equal(l.code, 0, l.err)
  assert.match(sent('/api/v1/chat/completions').body.messages[0].content[0].text, /^a road trip\nStyle: lo-fi hip-hop, dusty vinyl crackle/)
})

test('styles: Restyle redraws in a style, Custom adds one if asked; a Library style sends its images last and says so', async () => {
  const est = async (...argv) => JSON.parse((await cli(...argv, '--estimate')).out)
  const t = await cli('tools', 'image', '--search', 'restyle')
  assert.match(t.out, /image restyle \(edit, Style\)/)
  assert.match(t.out, /--field style=Hand-painted cel\|.*\|Knitted yarn world\|.*\|<a style of the Library>/)
  // a long list is printed once: the next tools with the same choices point at it, the output stays short in the agent's context
  const sheets = (await cli('tools', 'image', '--search', 'references')).out
  assert.equal(sheets.match(/Knitted yarn world/g).length, 1, sheets)
  assert.match(sheets, /--field style=<the \d+ choices of image \S+'s style above>\|<a style of the Library>/)
  const cams = (await cli('tools', 'video', '--search', 'camera')).out, first = cams.match(/^video (\S+)[^\n]*\n(?:    [^\n]*\n)*?    models: (?!the same)/m)
  assert.ok(first, cams)
  assert.match(cams, new RegExp(`models: the same as video ${first[1]}\\n`))
  const i = await est('image', '--tool', 'restyle', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--field', 'style=Knitted yarn world')
  assert.match(i.prompt, /^Redraw the first image in the style of a knitted yarn world: .+ Keep its composition/)
  const v = await est('video', '--tool', 'restyle', '--model', 'fake/vid', '--in', `video=${at('talk.mp4')}`, '--field', 'style=claymation')
  assert.match(v.prompt, /^Redraw every frame of the video in the style of claymation: .+ Keep the motion/)
  // Custom: no style, the user's words alone; a style, after them
  assert.equal((await est('image', '--model', 'fake/img', '--prompt', 'a fox on a hill')).prompt, 'a fox on a hill')
  assert.match((await est('video', '--model', 'fake/vid', '--prompt', 'a fox runs.', '--field', 'style=16-bit pixel art')).prompt, /^a fox runs\. Rendered in the style of 16-bit pixel art: /)
  // a Library style: its images after the others, the prompt names them and adds its words
  assert.match((await cli('styles', 'add', 'Ink', at('a.png'), '--words', 'thick brush ink')).out, /^Ink: 1 image · thick brush ink$/m)
  const r = await cli('image', '--tool', 'restyle', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--field', 'style=Ink', '--spend', '1')
  assert.equal(r.code, 0, r.err)
  const body = sent('/api/v1/images').body
  assert.match(body.prompt, /^Redraw the first image in the style of the last reference image: its medium, palette, line work, texture and light, never its subject or content \(thick brush ink\)\. Keep/)
  assert.equal(body.input_references.length, 2)
  // the job keeps the style's name: the dashboard finds its results by it
  const job = JSON.parse(fs.readFileSync(at('media', media().find(d => d.includes('-restyle-')), 'job.json'), 'utf8'))
  assert.equal(job.spec.fields.style, 'Ink')
  const c = await est('video', '--model', 'fake/vid', '--prompt', 'a fox runs', '--field', 'style=Ink')
  assert.match(c.prompt, /^a fox runs\. Rendered in the style of the last reference image: /)
  assert.match((await cli('styles', 'remove', 'Ink')).out, /no style yet/)
})

test('references: the prompt says where an input\'s images are; the model\'s count caps them, frames apart', async () => {
  const est = async (...argv) => JSON.parse((await cli(...argv, '--estimate')).out)
  const r = await est('image', '--tool', 'relight', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--in', `references=${at('a.png')}`, '--in', `references=${at('a.png')}`)
  assert.match(r.prompt, /^Relight the first image with .+\. Match the light, color and mood of images 2 to 3\. Shadows/)
  assert.doesNotMatch((await est('image', '--tool', 'relight', '--model', 'fake/img', '--in', `image=${at('a.png')}`)).prompt, /Match the light/)
  const f = await est('image', '--tool', 'face-swap', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--in', `face=${at('a.png')}`, '--in', `face=${at('a.png')}`)
  assert.match(f.prompt, /^Replace the face of the person in the first image with the face of the person in images 2 to 3\./)
  // Fake: Image takes 8: the source and 8 references are one too many, said before anything is sent
  const over = await cli('image', '--tool', 'relight', '--model', 'fake/img', '--in', `image=${at('a.png')}`, ...Array(8).fill(['--in', `references=${at('a.png')}`]).flat(), '--estimate')
  assert.match(over.err, /Fake: Image takes 8 reference images, this asks for 9/)
  // expand keeps them beside its canvas
  const x = await cli('image', '--tool', 'expand', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--in', `references=${at('a.png')}`, '--field', 'left=0.5', '--spend', '1')
  assert.equal(x.code, 0, x.err)
  assert.equal(sent('/api/v1/images').body.input_references.length, 2)
  // a video model: its references counted apart from its frames, a Library style's images last
  await cli('styles', 'add', 'Chalk', at('a.png'))
  const v = await est('video', '--tool', 'restyle', '--model', 'fake/vid', '--in', `video=${at('talk.mp4')}`, '--in', `references=${at('a.png')}`, '--in', `references=${at('a.png')}`, '--field', 'style=Chalk')
  assert.match(v.prompt, /in the style of the last reference image: .+ The people, products and clothes of reference images 1 to 2 keep their exact identity/)
  const tooMany = await cli('video', '--tool', 'restyle', '--model', 'fake/vid', '--in', `video=${at('talk.mp4')}`, ...Array(3).fill(['--in', `references=${at('a.png')}`]).flat(), '--field', 'style=Chalk', '--estimate')
  assert.match(tooMany.err, /Fake: Video takes 3 reference images, this asks for 4/)
  assert.match((await est('video', '--tool', 'inpaint', '--model', 'fake/vid', '--in', `video=${at('talk.mp4')}`, '--in', `sketch=${at('a.png')}`, '--in', `references=${at('a.png')}`, '--field', 'change=a cup')).prompt,
    /^In the video, change only the area painted in translucent magenta on the first reference image: put a cup \(as shown in the second reference image\) there/)
  // a frame and references: OpenRouter would keep the frame and drop the references, so nothing goes
  const both = await cli('video', '--model', 'fake/vid', '--prompt', 'a fox', '--in', `first_frame=${at('a.png')}`, '--in', `references=${at('a.png')}`, '--estimate')
  assert.match(both.err, /a first, middle or last frame and references do not go together/)
  await cli('styles', 'remove', 'Chalk')
})

test('a batch: one yes for the total, as many jobs as asked, side by side; a seed goes up by one a job', async () => {
  const no = await cli('image', '--prompt', 'a kite', '--model', 'fake/img', '--batch', '3')
  assert.equal(no.code, 2)
  assert.deepEqual([JSON.parse(no.out.trim()).estimate.amount, JSON.parse(no.out.trim()).estimate.detail.startsWith('3 × ')], [0.12, true])
  const before = media().length, lines = ledger().length
  const r = await cli('image', '--prompt', 'a kite', '--model', 'fake/img', '--batch', '3', '--spend', '0.12')
  assert.equal(r.code, 0, r.err)
  assert.deepEqual([media().length - before, ledger().length - lines, (r.out.match(/^done: /gm) ?? []).length], [3, 3, 3])
  const calls = fake.calls.filter(c => c.path === '/api/v1/videos' && c.method === 'POST').length
  const s = await cli('video', '--prompt', 'waves', '--model', 'fake/vid', '--seed', '7', '--batch', '2', '--spend', '2')
  assert.equal(s.code, 0, s.err)
  assert.deepEqual(fake.calls.filter(c => c.path === '/api/v1/videos' && c.method === 'POST').slice(calls).map(c => c.body.seed).sort(), [7, 8])
})

test('expand: the image on its larger frame, gray margins, at the model\'s closest ratio; no frame, nothing sent', async () => {
  const none = await cli('image', '--tool', 'expand', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--estimate')
  assert.match(none.err, /drag the frame wider or taller first/)
  const r = await cli('image', '--tool', 'expand', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--field', 'left=0.5', '--field', 'right=0.5', '--spend', '0.04')
  assert.equal(r.code, 0, r.err)
  const body = sent('/api/v1/images').body, png = at('sent-canvas.png')
  fs.writeFileSync(png, Buffer.from(body.input_references[0].image_url.url.split(',')[1], 'base64'))
  const c = probe(png).streams[0]
  assert.deepEqual([c.width, c.height, body.aspect_ratio, body.input_references.length], [128, 64, '16:9', 1])
  assert.match(body.prompt, /^The image sits on a larger canvas with flat gray margins/)
  const job = JSON.parse(fs.readFileSync(at('media', media().filter(d => d.includes('expand')).at(-1), 'job.json'), 'utf8'))
  assert.deepEqual(Object.keys(job.spec.inputs), ['image'], 'the original is kept for a remix, not the canvas')
})

test('speech: a voice that only answers PCM is wrapped into an MP3 at its rate; its cost from the generation stats, once they answer', async () => {
  const r = await cli('audio', '--model', 'fake/pcm-tts', '--prompt', 'Hello there', '--voice', 'bo', '--spend', '1')
  assert.equal(r.code, 0, r.err)
  assert.equal(sent('/api/v1/audio/speech').body.voice, 'bo')
  assert.match(r.out, /cost: \$0\.002/)
  const id = media().find(d => d.includes('voice'))
  const mp3 = probe(at('media', id, 'out.mp3'))
  assert.ok(mp3.streams.some(s => s.codec_type === 'audio'))
  assert.ok(Math.abs(+mp3.format.duration - 1) < 0.1, `1 s at the rate its type says, not ${mp3.format.duration} s`)
})

test('ElevenLabs straight, never by the router: its models first, a voice, its options, a dialogue; billed in its credits', async () => {
  const list = await cli('models', 'audio')
  const fx = 'filter_preset_id environment_id send_level distance background_noise_id pan previous_text next_text'
  assert.match(list.out, new RegExp(`^elevenlabs:eleven_v4 {2}Eleven v4 {2}\\[speech, dialogue, audio tags, options stability similarity_boost language_code apply_text_normalization ${fx}\\]$`, 'm'))
  assert.match(list.out, new RegExp(`^elevenlabs:eleven_multilingual_v2 .*options stability similarity_boost style speed use_speaker_boost apply_text_normalization ${fx}\\]$`, 'm'))
  assert.doesNotMatch(list.out, /multilingual_sts/)
  // Voice's first model, a voice needed; priced a credit a character, half on Turbo
  assert.match((await cli('audio', '--prompt', 'Bonjour', '--estimate')).err, /pick a voice/)
  const est = JSON.parse((await cli('audio', '--prompt', 'Bonjour à tous', '--voice', 'v1', '--estimate')).out)
  assert.deepEqual([est.provider, est.model, est.estimate.amount, est.estimate.unit], ['elevenlabs', 'eleven_v4', 14, 'credits'])
  assert.equal(JSON.parse((await cli('audio', '--model', 'eleven_v4_turbo', '--prompt', 'Bonjour à tous', '--voice', 'v1', '--estimate')).out).estimate.amount, 7)
  // its options checked: one the model lacks, a value out of range, a choice by its label
  assert.match((await cli('audio', '--prompt', 'x', '--voice', 'v1', '--option', 'speed=1.1', '--estimate')).err, /Eleven v4 has no option speed \(its options: stability, similarity_boost, language_code, apply_text_normalization, filter_preset_id/)
  assert.match((await cli('audio', '--model', 'eleven_multilingual_v2', '--prompt', 'x', '--voice', 'v1', '--option', 'speed=2', '--estimate')).err, /Speed \(speed\) is a number from 0.7 to 1.2/)
  assert.match((await cli('audio', '--model', 'eleven_flash_v2_5', '--prompt', 'x'.repeat(41), '--voice', 'v1', '--estimate')).err, /reads 40 characters at a time, this text has 41/)
  const r = await cli('audio', '--model', 'eleven_v3', '--prompt', '[whispers] Bonjour', '--voice', 'v1', '--option', 'stability=Robust', '--option', 'speed=0.9', '--option', 'language_code=fr', '--seed', '7', '--spend', '18')
  assert.equal(r.code, 0, r.err)
  const tts = sent('/el/v1/text-to-speech/v1/with-timestamps?output_format=mp3_44100_128')
  assert.deepEqual(tts.body, { model_id: 'eleven_v3', language_code: 'fr', seed: 7, text: '[whispers] Bonjour', voice_settings: { stability: 1, speed: 0.9 } })
  assert.equal(tts.auth, 'k-el')
  assert.deepEqual(ledger().at(-1) && [ledger().at(-1).provider, ledger().at(-1).actual, ledger().at(-1).actual_known, ledger().at(-1).unit], ['elevenlabs', 18, true, 'credits'])
  // a voice style preset goes as its audio tags before the words (ElevenLabs takes no « how it sounds »), counted
  const cued = JSON.parse((await cli('audio', '--prompt', 'Bonjour', '--voice', 'v1', '--field', 'instructions=ASMR whisper', '--estimate')).out)
  assert.equal(cued.estimate.amount, '[whispers] Bonjour'.length)
  await cli('audio', '--prompt', 'Bonjour', '--voice', 'v1', '--field', 'instructions=ASMR whisper', '--spend', String(cued.estimate.amount))
  assert.equal(sent('/el/v1/text-to-speech/v1/with-timestamps?output_format=mp3_44100_128').body.text, '[whispers] Bonjour')
  // no option asked, no voice settings sent: the voice's own
  await cli('audio', '--prompt', 'Salut', '--voice', 'v1', '--spend', '5')
  assert.equal(sent('/el/v1/text-to-speech/v1/with-timestamps?output_format=mp3_44100_128').body.voice_settings, undefined)
  // a dialogue: its lines and voices, on v4 or v3 only, its settings apart
  assert.match((await cli('audio', '--model', 'eleven_flash_v2_5', '--line', 'v1: Salut', '--line', 'v2: Bonjour', '--estimate')).err, /speaks one voice: a dialogue goes to Eleven v4 or v3/)
  const d = await cli('audio', '--line', 'v1: [laughs] Salut !', '--line', 'v2: Bonjour.', '--option', 'stability=0.3', '--spend', '24')
  assert.equal(d.code, 0, d.err)
  assert.deepEqual(sent('/el/v1/text-to-dialogue/with-timestamps?output_format=mp3_44100_128').body, { model_id: 'eleven_v4', inputs: [{ text: '[laughs] Salut !', voice_id: 'v1' }, { text: 'Bonjour.', voice_id: 'v2' }], settings: { stability: 0.3 } })
  assert.equal(ledger().at(-1).actual, 24)
  // a style preset in a dialogue: its tags before each line
  await cli('audio', '--line', 'v1: Salut', '--line', 'v2: Bonjour', '--field', 'instructions=Villain', '--spend', '53')
  assert.deepEqual(sent('/el/v1/text-to-dialogue/with-timestamps?output_format=mp3_44100_128').body.inputs.map(i => i.text), ['[menacing] [amused] Salut', '[menacing] [amused] Bonjour'])
  // a voice of the Library goes whole, put on the account first: this fake plan cannot clone
  await cli('elements', 'add', 'Lea', at('voice.mp3'), '--type', 'voice')
  const lib = await cli('audio', '--prompt', 'Bonjour', '--voice', '@Lea', '--spend', '7')
  assert.match(lib.err, /instant voice cloning/)
  assert.equal(ledger().at(-1).actual, 0)
})

// a generation's folder, from the CLI's « → media/<id> » line
const madeIn = r => at('media', r.out.match(/→ media\/(\S+)/)[1])
const jobIn = r => JSON.parse(fs.readFileSync(path.join(madeIn(r), 'job.json'), 'utf8'))

test('ElevenLabs voices: their captions beside the sound, their audio effects as asked; its other models listed beside them', async () => {
  const list = await cli('models', 'audio')
  assert.match(list.out, /^elevenlabs:eleven_text_to_sound_v2 {2}Eleven SFX v2 {2}\[sound, options duration_seconds loop prompt_influence\]$/m)
  assert.match(list.out, /^elevenlabs:scribe_v2 {2}Scribe v2 {2}\[transcribe, options language_code diarize num_speakers tag_audio_events no_verbatim temperature\]$/m)
  const r = await cli('audio', '--prompt', 'Bonjour à tous.', '--voice', 'v1', '--option', 'filter_preset_id=Phone', '--option', 'environment_id=hall', '--option', 'pan=-0.5', '--spend', '15')
  assert.equal(r.code, 0, r.err)
  assert.deepEqual(sent('/el/v1/text-to-speech/v1/with-timestamps?output_format=mp3_44100_128').body.audio_effects, { filter_preset_id: 'phone', environment_id: 'hall', pan: -0.5 })
  assert.deepEqual(jobIn(r).outputs, ['out.mp3', 'captions.srt'])
  assert.equal(fs.readFileSync(path.join(madeIn(r), 'captions.srt'), 'utf8'), '1\n00:00:00,000 --> 00:00:00,750\nBonjour à tous.\n')
  // a dialogue's captions: each line its own, though ElevenLabs runs them together
  const d = await cli('audio', '--line', 'v1: Salut Roger !', '--line', 'v2: Salut.', '--spend', '19')
  assert.equal(fs.readFileSync(path.join(madeIn(d), 'captions.srt'), 'utf8'), '1\n00:00:00,000 --> 00:00:00,650\nSalut Roger !\n\n2\n00:00:00,650 --> 00:00:00,950\nSalut.\n')
  // None leaves the effect out
  await cli('audio', '--prompt', 'Salut', '--voice', 'v1', '--option', 'filter_preset_id=none', '--spend', '5')
  assert.equal(sent('/el/v1/text-to-speech/v1/with-timestamps?output_format=mp3_44100_128').body.audio_effects, undefined)
})

test('sound effects straight from ElevenLabs, on either router: its length, loop and influence, 10 credits a second', async () => {
  const est = JSON.parse((await cli('audio', '--tool', 'sound-effect', '--prompt', 'a door slams', '--option', 'duration_seconds=2', '--estimate')).out)
  assert.deepEqual([est.provider, est.model, est.estimate.amount, est.estimate.known], ['elevenlabs', 'eleven_text_to_sound_v2', 20, true])
  assert.equal(JSON.parse((await cli('audio', '--tool', 'sound-effect', '--prompt', 'a door slams', '--estimate')).out).estimate.amount, 50)
  const r = await cli('audio', '--tool', 'sound-effect', '--prompt', 'rain on a window', '--field', 'style=Foley close-up', '--option', 'duration_seconds=0.5', '--option', 'loop=on', '--spend', '5')
  assert.equal(r.code, 0, r.err)
  assert.deepEqual(sent('/el/v1/sound-generation?output_format=mp3_44100_128').body, { text: 'rain on a window, realistic foley, close-miked, dry and detailed, no music', model_id: 'eleven_text_to_sound_v2', duration_seconds: 0.5, loop: true })
  assert.deepEqual([jobIn(r).outputs, ledger().at(-1).actual, ledger().at(-1).actual_known], [['out.mp3'], 5, true])
})

test('the command line refuses a field, an input or an option of another mode before anything is spent; a label stands for its value', async () => {
  const music = (...a) => cli('audio', '--tool', 'music', ...a, '--estimate')
  const no = await music('--model', 'music_v2_5', '--field', 'description=warm pads', '--field', 'length=10')
  assert.equal(no.code, 1)
  assert.match(no.err, /--field length \(Length \(0: its own\)\) only goes with --field mode=write: set that, or leave it out/)
  assert.match((await music('--model', 'music_v1', '--field', 'description=x', '--option', 'respect_sections_durations=on')).err, /--option respect_sections_durations \(Section lengths kept\) only goes with --field mode=write/)
  assert.match((await music('--model', 'music_v2_5', '--field', 'mode=write', '--field', 'style=pop', '--option', 'length=30')).err, /--option length \(Length \(s\)\) only goes with --field mode=describe/)
  assert.match((await music('--model', 'music_v2_5', '--field', 'mode=write', '--field', 'style=pop', '--in', `ref_audios=${at('voice.mp3')}`)).err, /--in ref_audios \(Sound\) only goes with --field mode=describe/)
  assert.match((await music('--model', 'music_v2_5', '--field', 'description=x', '--field', 'vocals=Instrumental', '--field', 'singer=@Zoe')).err, /--field singer \(Singer\) only goes with --field vocals=sung/)
  // Write by its label, its own Length: 20 s at 15 credits
  assert.equal(JSON.parse((await music('--model', 'music_v2_5', '--field', 'mode=Write', '--field', 'style=pop', '--field', 'length=20')).out).estimate.amount, 300)
  assert.ok(!fake.calls.some(c => c.path.startsWith('/el/v1/music')), 'nothing sent')
})

test('--out: the result in a folder of the user\'s, in no workspace; the job and its cost kept in media/ and the ledger', async () => {
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'media-out-')), dest = path.join(fresh, 'my-video', 'assets', 'sound')
  try {
    const r = await cliWith({ ...env, MEDIA_GENERATOR_DIR: fresh }, 'audio', '--tool', 'sound-effect', '--model', 'eleven_text_to_sound_v2', '--prompt', 'a door slams', '--option', 'duration_seconds=0.5', '--spend', '5', '--out', dest)
    assert.equal(r.code, 0, r.err)
    const [id] = fs.readdirSync(path.join(fresh, 'media')), job = JSON.parse(fs.readFileSync(path.join(fresh, 'media', id, 'job.json'), 'utf8'))
    assert.deepEqual(fs.readdirSync(dest), [`${id}-out.mp3`])
    assert.ok(r.out.includes(`done: ${path.join(dest, `${id}-out.mp3`)}`), r.out)
    assert.deepEqual([job.workspaces, job.out, job.spec.out], [[], dest, undefined])
    assert.ok(!fs.existsSync(path.join(fresh, 'workspaces')), 'no workspace made')
    assert.equal(fs.statSync(path.join(dest, `${id}-out.mp3`)).ino, fs.statSync(path.join(fresh, 'media', id, 'out.mp3')).ino, 'a hard link, not a copy')
    const spent = fs.readFileSync(path.join(fresh, 'ledger.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
    assert.deepEqual(spent.map(l => [l.id, l.actual]), [[id, 5]])
  } finally { fs.rmSync(fresh, { recursive: true, force: true }) }
})

test('Eleven Music: Describe\'s words and length, a sound as reference (uploaded, planned, conditioned), Write\'s sections as its plan', async () => {
  const music = (...a) => cli('audio', '--tool', 'music', '--model', 'music_v2_5', ...a)
  const est = JSON.parse((await music('--field', 'description=a calm lofi beat', '--estimate')).out)
  assert.deepEqual([est.provider, est.estimate.amount, est.estimate.known], ['elevenlabs', 450, true])
  const d = await music('--field', 'description=a calm lofi beat', '--field', 'vocals=instrumental', '--option', 'length=10', '--spend', '150')
  assert.equal(d.code, 0, d.err)
  assert.deepEqual(sent('/el/v1/music?output_format=mp3_44100_128').body, { model_id: 'music_v2_5', prompt: 'a calm lofi beat', music_length_ms: 10000, force_instrumental: true })
  assert.deepEqual(jobIn(d).eleven, { song_id: 'song-1' })
  // a sound as reference: its 2 s (an MP3's 2.04) uploaded and paid as a song of its length, the plan's first part
  // conditioned on it
  const ref = await music('--field', 'description=same vibe', '--in', `ref_audios=${at('voice.mp3')}`, '--option', 'length=10', '--option', 'condition_strength=high', '--spend', '181')
  assert.equal(ref.code, 0, ref.err)
  assert.match(sent('/el/v1/music/upload').form, /filename="voice\.mp3"/)
  assert.deepEqual(sent('/el/v1/music/plan').body, { prompt: 'same vibe', model_id: 'music_v2_5', music_length_ms: 10000 })
  const plan = sent('/el/v1/music?output_format=mp3_44100_128').body
  assert.deepEqual([Object.keys(plan), plan.composition_plan.chunks[0].conditioning_ref, plan.composition_plan.chunks[0].condition_strength], [['model_id', 'composition_plan'], { song_id: 'up-1', range: { start_ms: 0, end_ms: 2040 } }, 'high'])
  // Write: each [section] its lines, 4 s a line (10 s at least)
  const lyrics = 'lyrics=[Verse]\nLa nuit tombe\nSur la ville\n[Chorus]\nOn danse'
  assert.equal(JSON.parse((await music('--field', 'mode=write', '--field', 'style=french pop, piano', '--field', lyrics, '--estimate')).out).estimate.amount, 300)
  const w = await music('--field', 'mode=write', '--field', 'style=french pop, piano', '--field', lyrics, '--seed', '7', '--option', 'sign_with_c2pa=on', '--spend', '300')
  assert.equal(w.code, 0, w.err)
  // a seed with a plan only; Content Credentials asked
  assert.deepEqual([sent('/el/v1/music?output_format=mp3_44100_128').body.seed, sent('/el/v1/music?output_format=mp3_44100_128').body.sign_with_c2pa], [7, true])
  assert.deepEqual(sent('/el/v1/music?output_format=mp3_44100_128').body.composition_plan.chunks, [
    { text: '[Verse]\nLa nuit tombe\nSur la ville', duration_ms: 10000, positive_styles: ['french pop', 'piano'], negative_styles: [] },
    { text: '[Chorus]\nOn danse', duration_ms: 10000, positive_styles: ['french pop', 'piano'], negative_styles: [] }])
  // what it cannot take
  assert.match((await music('--field', 'description=x', '--in', `references=${at('a.png')}`, '--estimate')).err, /takes words and a sound: images and a video go to Suno on Kie/)
  assert.match((await music('--field', 'mode=write', '--field', lyrics, '--estimate')).err, /plays its sections in a style/)
})

test('music for a video and stems of any song: sent as forms, a ZIP\'s files kept by their names, priced by their seconds', async () => {
  const est = JSON.parse((await cli('audio', '--tool', 'video-music', '--in', `video=${at('talk.mp4')}`, '--estimate')).out)
  assert.deepEqual([est.model, est.estimate.amount, est.estimate.known], ['eleven_video_to_music', 45, true])
  const r = await cli('audio', '--tool', 'video-music', '--in', `video=${at('talk.mp4')}`, '--field', 'description=tense', '--field', 'style=cinematic, strings', '--option', 'separate_tracks=on', '--spend', '45')
  assert.equal(r.code, 0, r.err)
  const f = sent('/el/v1/music/video-to-music?output_format=mp3_44100_128').form
  for (const x of [/name="description"\r\n\r\ntense\r\n/, /name="tags"\r\n\r\ncinematic\r\n[\s\S]*name="tags"\r\n\r\nstrings\r\n/, /name="separate_tracks"\r\n\r\ntrue/, /filename="talk\.mp4"/]) assert.match(f, x)
  assert.deepEqual(jobIn(r).outputs, ['music.mp3', 'sfx.mp3'])
  const stems = (...a) => cli('audio', '--tool', 'stems', '--model', 'eleven_stem_separation', '--in', `clip=${at('voice.mp3')}`, ...a)
  // half a song's rate for voice + music, a song's for 6 tracks (2.04 s)
  assert.equal(JSON.parse((await stems('--estimate')).out).estimate.amount, 16)
  const s = await stems('--field', 'split=split_stem', '--spend', '31')
  assert.equal(s.code, 0, s.err)
  assert.match(sent('/el/v1/music/stem-separation?output_format=mp3_44100_128').form, /name="stem_variation_id"\r\n\r\nsix_stems_v1/)
  assert.deepEqual(jobIn(s).outputs, ['vocals.mp3', 'drums.mp3', 'bass.mp3', 'guitar.mp3', 'piano.mp3', 'other.mp3'])
  assert.match((await stems('--field', 'split=split_stem_advanced', '--estimate')).err, /one instrument taken out is Suno's/)
  // its own options, as the dashboard sends them: its tracks, Content Credentials
  await stems('--option', 'stem_variation_id=6 tracks', '--option', 'sign_with_c2pa=on', '--spend', '31')
  const f2 = sent('/el/v1/music/stem-separation?output_format=mp3_44100_128').form
  assert.match(f2, /name="stem_variation_id"\r\n\r\nsix_stems_v1/)
  assert.match(f2, /name="sign_with_c2pa"\r\n\r\ntrue/)
})

test('a voice designed or remixed: 3 previews, one kept as a voice of the account and of the Library, then remixed by its id', async () => {
  assert.match((await cli('audio', '--tool', 'design-voice', '--field', 'description=a calm voice', '--field', 'text=too short', '--estimate')).err, /100 to 1,000 characters/)
  // a credit a character of its text, once for the 3 previews; one it writes is counted after, by its length
  assert.equal(JSON.parse((await cli('audio', '--tool', 'design-voice', '--field', 'description=a calm voice', '--field', `text=${'a'.repeat(120)}`, '--estimate')).out).estimate.amount, 120)
  const r = await cli('audio', '--tool', 'design-voice', '--field', 'description=a warm low female voice, French', '--option', 'loudness=0.2', '--accept-unknown')
  assert.equal(r.code, 0, r.err)
  assert.deepEqual(sent('/el/v1/text-to-voice/design?output_format=mp3_44100_128').body, { voice_description: 'a warm low female voice, French', model_id: 'eleven_ttv_v3', auto_generate_text: true, loudness: 0.2 })
  const job = jobIn(r)
  assert.deepEqual([job.outputs, job.voices.map(v => v.generated_voice_id), job.actual], [['preview-1.mp3', 'preview-2.mp3', 'preview-3.mp3'], ['gen-1', 'gen-2', 'gen-3'], 'A preview of the voice.'.length])
  const k = await cli('elements', 'keep', 'Claire', '--from', job.id, '--take', '2')
  assert.equal(k.code, 0, k.err)
  assert.deepEqual(sent('/el/v1/text-to-voice').body, { voice_name: 'Claire', voice_description: 'a warm low female voice, French', generated_voice_id: 'gen-2' })
  const el = JSON.parse((await cli('elements', 'show', 'Claire')).out)
  assert.deepEqual([el.type, el.voice_id, el.files.length, el.files[0].endsWith('-preview-2.mp3')], ['voice', 'v-gen-2', 1, true])
  assert.match((await cli('elements', 'keep', 'Claire', '--from', job.id)).err, /in the Library already/)
  const m = await cli('audio', '--tool', 'remix-voice', '--voice', '@Claire', '--field', 'description=older, slower', '--accept-unknown')
  assert.equal(m.code, 0, m.err)
  assert.deepEqual(sent('/el/v1/text-to-voice/v-gen-2/remix?output_format=mp3_44100_128').body, { voice_description: 'older, slower', auto_generate_text: true })
})

test('transcribe: a clip\'s words as text and captions, each speaker\'s turn; its text given, those words timed', async () => {
  const est = JSON.parse((await cli('audio', '--tool', 'transcribe', '--in', `clip=${at('talk.mp4')}`, '--estimate')).out)
  assert.deepEqual([est.model, est.estimate.amount, est.estimate.known], ['scribe_v3', 2, true])
  // keyterms: a quarter more
  assert.equal(JSON.parse((await cli('audio', '--tool', 'transcribe', '--in', `clip=${at('talk.mp4')}`, '--field', 'keyterms=Lucie', '--estimate')).out).estimate.amount, 3)
  const r = await cli('audio', '--tool', 'transcribe', '--in', `clip=${at('talk.mp4')}`, '--field', 'keyterms=Kie.ai, Lucie', '--option', 'diarize=on', '--spend', '4')
  assert.equal(r.code, 0, r.err)
  const f = sent('/el/v1/speech-to-text').form
  // a video sends its sound alone
  for (const x of [/name="model_id"\r\n\r\nscribe_v3/, /name="keyterms"\r\n\r\nKie\.ai\r\n[\s\S]*name="keyterms"\r\n\r\nLucie/, /name="diarize"\r\n\r\ntrue/, /filename="sound-\w+\.mp3"/]) assert.match(f, x)
  assert.deepEqual(jobIn(r).outputs, ['transcript.txt', 'captions.srt', 'words.json'])
  assert.equal(fs.readFileSync(path.join(madeIn(r), 'transcript.txt'), 'utf8'), 'Speaker 1: Hello there.\n\nSpeaker 2: How are you?\n')
  assert.equal(fs.readFileSync(path.join(madeIn(r), 'captions.srt'), 'utf8'), '1\n00:00:00,000 --> 00:00:00,800\nHello there.\n\n2\n00:00:01,600 --> 00:00:02,400\nHow are you?\n')
  // the words timed: a transcript's rate (2.04 s)
  const a = await cli('audio', '--tool', 'transcribe', '--in', `clip=${at('voice.mp3')}`, '--field', 'text=Hello world.', '--spend', '3')
  assert.equal(a.code, 0, a.err)
  assert.match(sent('/el/v1/forced-alignment').form, /name="text"\r\n\r\nHello world\./)
  assert.equal(fs.readFileSync(path.join(madeIn(a), 'captions.srt'), 'utf8'), '1\n00:00:00,000 --> 00:00:00,900\nHello world.\n')
})

test('change voice: through eleven.mjs and ElevenLabs, in credits; their dollars once a paid plan is set', async () => {
  const no = await cli('audio', '--tool', 'change-voice', '--in', `clip=${at('talk.mp4')}`, '--voice', 'v1')
  assert.equal(no.code, 2)
  assert.match(no.err, /: 50 credits \(voice change/)
  assert.match((await cli('setup', 'set', 'elevenlabs.plan=gold')).err, /elevenlabs\.plan is one of free, starter, creator, pro, scale, business, or none/)
  await cli('setup', 'set', 'elevenlabs.plan=starter')
  const r = await cli('audio', '--tool', 'change-voice', '--in', `clip=${at('talk.mp4')}`, '--voice', 'v1', '--spend', '50')
  assert.equal(r.code, 0, r.err)
  assert.match(r.out, /cost: 50 credits · \$0\.01\n/)
  const line = ledger().at(-1)
  assert.deepEqual([line.provider, line.unit, line.actual, line.actual_known, line.usd], ['elevenlabs', 'credits', 50, true, 0.01])
  assert.match(fake.calls.find(c => c.path.startsWith('/el/v1/voice-changer/v1')).path, /output_format=mp3_44100_128/)
  // Voice Changer v2's controls: sent away from their defaults only, each in its mode (an accent speaks, a pitch sings)
  const changed = async (...fields) => {
    const x = await cli('audio', '--tool', 'change-voice', '--in', `clip=${at('talk.mp4')}`, '--voice', 'v1', ...fields.flatMap(f => ['--field', f]), '--spend', '50')
    assert.equal(x.code, 0, x.err)
    return fake.calls.filter(c => c.path.startsWith('/el/v1/voice-changer/v1')).at(-1).form
  }
  let form = await changed('accent=british', 'accent_strength=0.6', 'cadence=0.3')
  for (const [k, v] of [['target_accent', 'british'], ['accent_strength', '0.6'], ['cadence_strength', '0.3']]) assert.match(form, new RegExp(`name="${k}"\r\n\r\n${v}\r\n`))
  assert.doesNotMatch(form, /voice_changer_mode|pitch_shift_semitones|melody_strength/)
  form = await changed('mode=singing', 'pitch=-5')
  assert.match(form, /name="voice_changer_mode"\r\n\r\nsinging\r\n[\s\S]*name="pitch_shift_semitones"\r\n\r\n-5\r\n/)
  assert.doesNotMatch(form, /target_accent|accent_strength|cadence_strength/)
  assert.match((await cli('audio', '--tool', 'change-voice', '--in', `clip=${at('talk.mp4')}`, '--voice', 'v1', '--field', 'pitch=2', '--estimate')).err, /--field pitch \(Pitch\) only goes with --field mode=singing/)
  // a voice of the Library: priced like any, put on ElevenLabs when the job runs (this fake account cannot clone)
  await cli('elements', 'add', 'Narr', at('voice.mp3'), '--type', 'voice')
  assert.match((await cli('audio', '--tool', 'change-voice', '--in', `clip=${at('talk.mp4')}`, '--voice', '@Narr')).err, /: 50 credits · \$0\.01 \(voice change/)
  assert.match((await cli('audio', '--tool', 'change-voice', '--in', `clip=${at('talk.mp4')}`, '--voice', '@Nobody', '--estimate')).err, /no voice @Nobody in the Library/)
  const lib = await cli('audio', '--tool', 'change-voice', '--in', `clip=${at('talk.mp4')}`, '--voice', '@Narr', '--spend', '50')
  assert.match(lib.err, /instant voice cloning|upgrade/i)
})

test('isolate voice: always ElevenLabs\' Voice Isolator (any router), by the minute; a video comes back with its voice alone, a sound as an MP3', async () => {
  // 4.6 s at least (ElevenLabs' 400 otherwise), said with the estimate
  assert.match((await cli('audio', '--tool', 'isolate-voice', '--in', `clip=${at('talk.mp4')}`, '--estimate')).err, /takes 4\.6 s at least: talk\.mp4 lasts 3\.0 s/)
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=6', '-f', 'lavfi', '-i', 'sine=d=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-shortest', at('talk6.mp4')])
  const est = JSON.parse((await cli('audio', '--tool', 'isolate-voice', '--in', `clip=${at('talk6.mp4')}`, '--estimate')).out)
  assert.deepEqual([est.provider, est.model, est.estimate.amount, est.estimate.unit], ['elevenlabs', 'voice_isolator', 100, 'credits'])
  const r = await cli('audio', '--tool', 'isolate-voice', '--in', `clip=${at('talk6.mp4')}`, '--spend', '100')
  assert.equal(r.code, 0, r.err)
  assert.ok(fake.calls.some(c => c.path === '/el/v1/audio-isolation'))
  const id = media().filter(d => d.includes('-isolate-voice-')).at(-1), job = JSON.parse(fs.readFileSync(at('media', id, 'job.json'), 'utf8'))
  assert.deepEqual([job.outputs, job.provider], [['out.mp4'], 'elevenlabs'])
  assert.deepEqual(probe(at('media', id, 'out.mp4')).streams.map(s => s.codec_type).sort(), ['audio', 'video'])
  assert.deepEqual([ledger().at(-1).tool, ledger().at(-1).provider, ledger().at(-1).unit], ['isolate-voice', 'elevenlabs', 'credits'])
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=d=6', at('voice6s.mp3')])
  assert.equal(JSON.parse((await cli('audio', '--tool', 'isolate-voice', '--in', `clip=${at('voice6s.mp3')}`, '--estimate')).out).estimate.amount, 101)
})

test('refusals said in ElevenLabs\' words: a key without dubbing_write, a plan without voice cloning; nothing counted', async () => {
  const t = await cli('audio', '--tool', 'translate', '--in', `clip=${at('talk.mp4')}`, '--field', 'to=fr', '--spend', '150')
  assert.equal(t.code, 3)
  assert.match(t.err, /: 401 The API key you used is missing the permission dubbing_write to execute this operation\.\s*\(/)
  assert.deepEqual([ledger().at(-1).tool, ledger().at(-1).actual, ledger().at(-1).status], ['translate', 0, 'failed'])
  const c = await cli('voice-clone', 'Me', at('talk.mp4'))
  assert.equal(c.code, 1)
  assert.equal(c.err.trim(), 'error: ElevenLabs /v1/voices/add: 400 Your subscription does not include instant voice cloning. Please upgrade your plan.')
})

test('a song on OpenRouter (Lyria): one prompt from what is written, images beside, the audio streamed back, its words kept', async () => {
  assert.match((await cli('audio', '--tool', 'music', '--model', 'fake/lyria', '--field', 'description=x', '--in', `ref_audios=${at('voice.mp3')}`, '--estimate')).err, /takes images only/)
  const r = await cli('audio', '--tool', 'music', '--model', 'fake/lyria', '--field', 'mode=write', '--field', 'title=Night', '--field', 'style=synthwave, 100 BPM', '--field', 'lyrics=[Verse] road', '--option', 'temperature=1.2', '--spend', '0.04')
  assert.equal(r.code, 0, r.err)
  const body = sent('/api/v1/chat/completions').body
  assert.deepEqual([body.modalities, body.stream, body.temperature, body.messages[0].content[0].text, body.messages[0].content.length], [['text', 'audio'], true, 1.2, 'Title: Night\nStyle: synthwave, 100 BPM\nLyrics:\n[Verse] road', 1])
  const id = media().find(d => d.includes('-music-'))
  assert.deepEqual(JSON.parse(fs.readFileSync(at('media', id, 'job.json'), 'utf8')).outputs, ['out.mp3', 'lyrics.txt'])
  assert.ok(probe(at('media', id, 'out.mp3')).streams.some(s => s.codec_type === 'audio'))
  // images go beside Describe's words (Write takes none, as in the dashboard)
  const d = await cli('audio', '--tool', 'music', '--model', 'fake/lyria', '--field', 'description=a night drive', '--in', `references=${at('a.png')}`, '--spend', '0.04')
  assert.equal(d.code, 0, d.err)
  assert.equal(sent('/api/v1/chat/completions').body.messages[0].content[1].type, 'image_url')
})

test('draft: the agent\'s prompt for the composer, nothing generated; credits: balances and this month', async () => {
  const before = media().length
  await cli('draft', '--space', 'video', '--tool', 'orbit', '--model', 'openrouter:fake/vid', '--prompt', 'slow orbit around the vase')
  const d = JSON.parse(fs.readFileSync(at('.cache', 'drafts.json'), 'utf8')).video
  assert.deepEqual([d.tool, d.prompt], ['orbit', 'slow orbit around the vase'])
  assert.equal(media().length, before)
  // (the plan set here, and what is left whatever the tests before spent: its dollars at the Starter plan's rate)
  await cli('setup', 'set', 'elevenlabs.plan=starter')
  const c = await cli('credits')
  assert.match(c.out, /openrouter: \$13\.71 left on the account, \$18\.62 left on this key, \$1\.38 used this month/)
  const [, left, usd] = /elevenlabs: ([\d,]+) credits · \$([\d.]+) left of 10000/.exec(c.out) ?? assert.fail(c.out)
  assert.equal(+usd, Math.round(+left.replace(/,/g, '') * 0.0002 * 100) / 100)
  assert.match(c.out, /openrouter this month here: \$\d+\.\d+/)
})

test('the folder\'s .gitignore keeps the media, elements, styles, ledger and settings, and drops the cache', () => {
  const gi = fs.readFileSync(at('.gitignore'), 'utf8')
  assert.match(gi, /^\.cache\/$/m)
  execFileSync('git', ['init', '-q'], { cwd: home })
  const ignored = f => { try { execFileSync('git', ['check-ignore', '-q', f], { cwd: home }); return true } catch { return false } }
  assert.deepEqual(['media/x/out.png', 'elements/Lulu/a.png', 'styles/Ink/a.png', 'ledger.jsonl', 'settings.json', '.cache/models-video.json'].map(ignored), [false, false, false, false, false, true])
})

test('the server: state, estimate, a threshold asks first (409), a confirmed click runs to the end; it stops with its agent', { timeout: 30000 }, async t => {
  const port = 42000 + Math.floor(Math.random() * 500), url = `http://127.0.0.1:${port}`
  // its own catalog: the server reads the fake's at its start
  const srv = spawn(process.execPath, [engine, 'serve'], { cwd: home, env: { ...env, MEDIA_GENERATOR_PORT: `${port}`, MEDIA_GENERATOR_CATALOG: path.join(home, 'catalog-server.json') } })
  t.after(() => srv.kill())
  let log = ''
  srv.stdout.on('data', d => (log += d))
  for (let i = 0; i < 50; i++) { if (await fetch(url + '/__media-generator').then(r => r.ok).catch(() => false)) break; await new Promise(ok => setTimeout(ok, 100)) }
  const post = (p, body) => fetch(url + p, { method: 'POST', body: JSON.stringify(body) }).then(async r => ({ code: r.status, body: await r.json() }))
  for (let i = 0; i < 50 && !log.includes('new models'); i++) await new Promise(ok => setTimeout(ok, 100))
  assert.match(log, /OpenRouter: 4 new models \(NewLab: New Image, NewLab: New Video, NewLab: New Edit, NewLab: New Voice\)/, 'the catalog read at the start')
  const state = await fetch(url + '/api/state').then(r => r.json())
  assert.equal(state.home, home)
  assert.deepEqual(state.fake, { on: true, bases: [`${fake.base}/api/v1`, `${fake.base}/el`] }, 'the fake APIs, for the header\'s badge and toggle')
  assert.deepEqual(Object.keys(state.keys), ['openrouter', 'management', 'kie', 'elevenlabs'])
  // the toggle: off, the real APIs; on again, the fake
  assert.deepEqual((await post('/api/fake', { on: false })).body, { on: false, bases: state.fake.bases })
  assert.equal((await fetch(url + '/api/state').then(r => r.json())).fake.on, false)
  assert.equal((await post('/api/fake', { on: true })).body.on, true)
  // developer mode: unset, on for a server started on fake APIs; turned off, the fakes off with it (the header hides
  // them); on again, the fakes on
  assert.equal(state.settings.developer.on, true)
  const dev = async () => fetch(url + '/api/state').then(r => r.json()).then(s => [s.settings.developer.on, s.fake.on])
  await post('/api/settings', { developer: { on: false } })
  assert.deepEqual(await dev(), [false, false])
  await post('/api/settings', { developer: { on: true } })
  assert.deepEqual(await dev(), [true, true])
  // another router's models, for Development's prompt
  assert.ok((await fetch(url + '/api/models?kind=video&router=kie').then(r => r.json())).every(m => m.provider === 'kie'))
  // Settings' « Update the list »: what the catalog adds, the ones found this time apart; the models then carry them
  assert.equal(state.catalog.added, 4)
  const up = (await post('/api/models/refresh', {})).body
  assert.deepEqual(up.added.video, [{ id: 'openrouter:fake/new-vid', name: 'NewLab: New Video', found: false }, { id: 'openrouter:fake/new-edit', name: 'NewLab: New Edit', found: false }], 'nothing new since the start')
  const fresh = (await fetch(url + '/api/models?kind=video').then(r => r.json())).find(m => m.model === 'fake/new-vid')
  assert.equal(fresh.new, true)
  assert.equal(fresh.from, '$0.015 for 3 s at 480p')
  assert.ok(state.media.length > 0)
  assert.equal(state.drafts.video.tool, 'orbit')
  // the Library's styles: made from the page with their words, in the state with how a prompt cites them, removed
  const added = await post('/api/styles', { name: 'Pen', paths: [at('a.png'), at('a.png')], words: 'fine pen' })
  assert.deepEqual(added.body.map(s => [s.name, s.files.length, s.words]), [['Pen', 1, 'fine pen']])
  const pen = (await fetch(url + '/api/state').then(r => r.json())).styles[0]
  assert.match(pen.text, /^the last reference image: .+ \(fine pen\)$/)
  assert.equal((await post('/api/styles', { name: '../x', paths: [] })).code, 400)
  // its words change alone, without new images
  assert.deepEqual((await post('/api/styles', { name: 'Pen', words: 'finer pen' })).body.map(s => [s.files.length, s.words]), [[1, 'finer pen']])
  assert.deepEqual((await post('/api/styles', { name: 'Pen', remove: true })).body, [])
  // a sound style: its family and words, no image; without words, refused
  assert.deepEqual((await post('/api/styles', { name: 'Hum', for: 'music', words: 'warm synths' })).body.map(s => [s.name, s.for, s.files.length, s.text]), [['Hum', 'music', 0, 'warm synths']])
  assert.match((await post('/api/styles', { name: 'Hiss', for: 'sound' })).body.error, /a sound style is its words/)
  assert.equal((await post('/api/styles', { name: 'Hum', for: 'voice', words: 'x' })).code, 400)
  assert.deepEqual((await post('/api/styles', { name: 'Hum', remove: true })).body, [])
  // the Library's Elements: in the state, made and changed from the page; a voice refused by ElevenLabs says why
  assert.equal((await post('/api/elements', { name: 'Zoe', type: 'character', paths: [at('a.png')] })).code, 400)
  const made = await post('/api/elements', { name: 'Zoe', type: 'character', words: 'red hair', paths: [...two(), at('c.png'), '/etc/hosts'] })
  assert.deepEqual(made.body.filter(e => e.name === 'Zoe').map(e => [e.type, e.files.length, e.words]), [['character', 3, 'red hair']])
  assert.equal((await post('/api/elements', { name: 'Zoe', type: 'hero' })).code, 400)
  await post('/api/elements', { name: 'Zoe', words: 'short red hair', drop: ['a.png'] })
  const zoe = (await fetch(url + '/api/state').then(r => r.json())).elements.find(e => e.name === 'Zoe')
  assert.deepEqual([zoe.type, zoe.words, zoe.files.length], ['character', 'short red hair', 2])
  // never under 2
  assert.equal((await post('/api/elements', { name: 'Zoe', drop: ['b.png'] })).code, 400)
  await post('/api/elements', { name: 'Vox', type: 'voice', paths: [at('voice.mp3')] })
  const cloned = await post('/api/elements', { name: 'Vox', elevenlabs: true })
  assert.deepEqual([cloned.code, /instant voice cloning/.test(cloned.body.error)], [400, true])
  // a Suno voice is made of a singer of the Library (not a spoken voice), on Kie only
  assert.match((await post('/api/elements/suno', { name: 'Vox' })).body.error, /no singer @Vox/)
  await post('/api/elements', { name: 'Siren', type: 'singer', paths: [at('voice.mp3')] })
  assert.deepEqual((await fetch(url + '/api/state').then(r => r.json())).elements.find(e => e.name === 'Siren')?.type, 'singer')
  assert.match((await post('/api/elements/suno', { name: 'Siren' })).body.error, /made on Kie/)
  for (const name of ['Zoe', 'Vox', 'Siren']) await post('/api/elements', { name, remove: true })
  // where a sound sings the most: 30 s holding all of its 20 s of voice
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono:d=12', '-f', 'lavfi', '-i', 'sine=f=330:d=20', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono:d=8', '-filter_complex', '[0][1][2]concat=n=3:v=0:a=1', at('sung.mp3')])
  const sung = (await post('/api/sung', { path: at('sung.mp3') })).body
  assert.ok(sung.start <= 12 && sung.end >= 32 && Math.abs(sung.sung - 20) < 1, JSON.stringify(sung))
  const spec = { kind: 'image', tool: 'free', model: 'openrouter:fake/img', prompt: 'a lighthouse', inputs: {}, params: { n: 2 } }
  const est = await post('/api/estimate', spec)
  assert.deepEqual([est.body.estimate.amount, est.body.shown, est.body.needs], [0.08, '$0.08', null])
  // the tool list's price of a voice, before its text: per character, not an error
  const voice = await post('/api/estimate', { kind: 'audio', tool: 'voice', model: 'openrouter:fake/tts', prompt: '', fields: {}, inputs: {}, params: {}, probe: true })
  assert.deepEqual([voice.code, voice.body.estimate?.known, voice.body.estimate?.detail], [200, false, 'per character of its text'])
  // what the composer kept from the other mode is left out, never refused: Write's Length in Describe, Describe's in Write
  const music = (fields, options) => post('/api/estimate', { kind: 'audio', tool: 'music', model: 'music_v2_5', prompt: '', fields, inputs: {}, params: { options } })
  assert.deepEqual((await music({ description: 'warm pads', length: '60' }, { length: 10 })).body.estimate.amount, 150)
  assert.deepEqual((await music({ mode: 'write', style: 'pop', length: '20' }, { length: 90 })).body.estimate.amount, 300)
  await post('/api/settings', { openrouter: { threshold: 0.05 } })
  const ask = await post('/api/generate', spec)
  assert.deepEqual([ask.code, ask.body.needs, ask.body.shown], [409, 'threshold', '$0.08'])
  const go = await post('/api/generate', { ...spec, confirm: true })
  assert.equal(go.code, 200)
  let job
  for (let i = 0; i < 100 && job?.status !== 'done'; i++) { await new Promise(ok => setTimeout(ok, 100)); job = (await fetch(url + '/api/state').then(r => r.json())).media.find(m => m.id === go.body.id) }
  assert.deepEqual([job.status, job.by, job.outputs], ['done', 'dashboard', ['out-1.png', 'out-2.png']])
  assert.equal((await fetch(`${url}/files?path=${encodeURIComponent(at('media', job.id, 'out-1.png'))}`)).headers.get('content-type'), 'image/png')
  assert.equal((await fetch(`${url}/files?path=${encodeURIComponent('/etc/hosts')}`)).status, 404)
  // a range past a small file's end stops at its end (a text tile's first 2 KB), one past it is refused
  const png = `${url}/files?path=${encodeURIComponent(at('media', job.id, 'out-1.png'))}`, size = fs.statSync(at('media', job.id, 'out-1.png')).size
  const part = await fetch(png, { headers: { Range: `bytes=0-${size + 5000}` } })
  assert.deepEqual([part.status, part.headers.get('content-range'), (await part.arrayBuffer()).byteLength], [206, `bytes 0-${size - 1}/${size}`, size])
  assert.equal((await fetch(png, { headers: { Range: `bytes=${size + 10}-` } })).status, 416)
  // the presets' samples, shipped with the engine, and nothing beside them
  const sample = await fetch(`${url}/previews/sound-styles/horror.m4a`)
  assert.deepEqual([sample.status, sample.headers.get('content-type')], [200, 'audio/mp4'])
  assert.equal((await fetch(`${url}/previews/..%2F..%2Fmedia.mjs`)).status, 404)
  // a batch from the dashboard: its total asks first, then as many jobs
  const batch = { ...spec, params: {}, batch: 2 }
  assert.deepEqual([(await post('/api/estimate', batch)).body.shown, (await post('/api/generate', batch)).code], ['$0.08', 409])
  assert.equal((await post('/api/generate', { ...batch, confirm: true })).body.ids.length, 2)
  // a frame of a video at a moment, to paint a mask on
  const frame = await post('/api/frame', { path: at('talk.mp4'), t: 1.5 })
  assert.equal(probe(frame.body.path).streams[0].width, 320)
  // past the picture's end (a sound longer than it), the last frame there is
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=25:d=1', '-f', 'lavfi', '-i', 'sine=d=1.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', at('short-picture.mp4')])
  for (const ask of [{ t: 1.4 }, { last: true }]) assert.equal(probe((await post('/api/frame', { path: at('short-picture.mp4'), ...ask })).body.path).streams[0].width, 160)
  // Edit reference: a sent video cut to 0.5–2 s and to its left half, as a new file with its sound; the original stays
  const cut = await post('/api/cut', { path: at('talk.mp4'), start: 0.5, end: 2, crop: { x: 0, y: 0, w: 0.5, h: 1 } }), c = probe(cut.body.path), v = c.streams.find(s => s.codec_type === 'video')
  assert.deepEqual([path.dirname(cut.body.path), v.width, v.height, c.streams.some(s => s.codec_type === 'audio')], [at('.cache', 'uploads'), 160, 180, true])
  assert.ok(Math.abs(c.format.duration - 1.5) < 0.1, `cut to ${c.format.duration} s`)
  assert.ok(Math.abs(probe(at('talk.mp4')).format.duration - 3) < 0.1)
  // a sound alone: an .mp3 of the part
  const said = (await post('/api/cut', { path: at('voice.mp3'), start: 0.5, end: 1.5 })).body.path, sp = probe(said)
  assert.deepEqual([path.extname(said), sp.streams.map(s => s.codec_type)], ['.mp3', ['audio']])
  assert.ok(Math.abs(sp.format.duration - 1) < 0.1, `cut to ${sp.format.duration} s`)
  assert.deepEqual([(await post('/api/cut', { path: '/etc/hosts', end: 1 })).code, (await post('/api/cut', { path: at('talk.mp4'), start: 2, end: 2 })).code], [403, 400])
  // a file dropped on the page goes to the library: moved out of the uploads, a free local result of its kind, no ledger line
  const sentPng = at('.cache', 'uploads', '123-photo.png'), spent = ledger().length
  fs.copyFileSync(at('a.png'), sentPng)
  const imported = await post('/api/import', { path: sentPng }), listed = (await fetch(url + '/api/state').then(r => r.json())).media.find(m => m.id === imported.body.id)
  assert.deepEqual([listed.kind, listed.status, listed.provider, listed.label, listed.outputs, fs.existsSync(sentPng), ledger().length], ['image', 'done', 'local', 'Imported', ['photo.png'], false, spent])
  assert.equal((await post('/api/import', { path: cut.body.path })).body.kind, 'video')
  fs.writeFileSync(at('.cache', 'uploads', '124-notes.txt'), 'hi')
  assert.deepEqual([(await post('/api/import', { path: at('talk.mp4') })).code, (await post('/api/import', { path: at('.cache', 'uploads', '124-notes.txt') })).code], [403, 400])
  // the agent it works for quits: the server stops
  const agent = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'])
  await post(`/__media-generator/owner?pid=${agent.pid}`, {})
  const stopped = await new Promise(ok => { const t = setTimeout(() => ok(false), 8000); srv.on('exit', () => { clearTimeout(t); ok(true) }) })
  assert.ok(stopped, 'the server stops once its agent has quit')
})

test('the dashboard lives as long as the outermost agent app above it (Claude Desktop above its sessions), not one session', { skip: process.platform === 'win32', timeout: 40000 }, async t => {
  const port = 43000 + Math.floor(Math.random() * 300), url = `http://127.0.0.1:${port}`, bin = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-'))
  const pause = ms => new Promise(ok => setTimeout(ok, ms))
  // an app named claude (Desktop) runs a session named claude, which opens the dashboard and quits; then the app quits
  const link = path.join(bin, 'claude')
  fs.symlinkSync(process.execPath, link)
  fs.writeFileSync(path.join(bin, 'session.js'), `require('child_process').execFileSync(${JSON.stringify(process.execPath)}, [${JSON.stringify(engine)}, 'studio'], { stdio: 'ignore' }); setTimeout(() => {}, 300)`)
  fs.writeFileSync(path.join(bin, 'app.js'), `require('fs').writeFileSync(${JSON.stringify(path.join(bin, 'app.pid'))}, String(process.pid)); const s = require('child_process').spawn(${JSON.stringify(link)}, [${JSON.stringify(path.join(bin, 'session.js'))}], { stdio: 'ignore' }); s.on('exit', () => require('fs').writeFileSync(${JSON.stringify(path.join(bin, 'session.done'))}, '')); setTimeout(() => {}, 60000)`)
  // (outside this test's own agent: the app's parent is gone, as Desktop's is launchd)
  spawn('/bin/sh', ['-c', `"${link}" "${path.join(bin, 'app.js')}" &`], { env: { ...env, MEDIA_GENERATOR_PORT: `${port}` }, detached: true, stdio: 'ignore' }).unref()
  const up = () => fetch(url + '/__media-generator').then(r => r.ok, () => false)
  t.after(async () => { await fetch(url + '/__media-generator/quit', { method: 'POST' }).catch(() => {}); try { process.kill(+fs.readFileSync(path.join(bin, 'app.pid'), 'utf8')) } catch {} })
  for (let i = 0; i < 150 && !fs.existsSync(path.join(bin, 'session.done')); i++) await pause(100)
  assert.ok(fs.existsSync(path.join(bin, 'session.done')), 'the session opened the dashboard and quit')
  await pause(2500)
  assert.ok(await up(), 'the server outlives the session')
  process.kill(+fs.readFileSync(path.join(bin, 'app.pid'), 'utf8'))
  let down = false
  for (let i = 0; i < 50 && !(down = !(await up())); i++) await pause(200)
  assert.ok(down, 'the server stops once the app has quit')
})

test('the agent fills the composer and submits it: checked first, the page answers, one page takes a submit', { timeout: 60000 }, async t => {
  const port = 43400 + Math.floor(Math.random() * 300), url = `http://127.0.0.1:${port}`, e = { ...env, MEDIA_GENERATOR_PORT: `${port}` }
  const pause = ms => new Promise(ok => setTimeout(ok, ms))
  const srv = spawn(process.execPath, [engine, 'serve'], { cwd: home, env: { ...e, MEDIA_GENERATOR_CATALOG: path.join(home, 'catalog-server3.json') } })
  t.after(() => srv.kill())
  for (let i = 0; i < 50; i++) { if (await fetch(url + '/__media-generator').then(r => r.ok).catch(() => false)) break; await pause(100) }
  const post = (p, body) => fetch(url + p, { method: 'POST', body: JSON.stringify(body) }).then(async r => ({ code: r.status, body: await r.json() }))
  const drafts = () => JSON.parse(fs.readFileSync(at('.cache', 'drafts.json'), 'utf8'))
  const until = async get => { for (let i = 0; i < 100; i++) { const v = get(); if (v) return v; await pause(100) } }
  // the catalogs' French, for a page in French
  const fr = await fetch(url + '/api/fr').then(r => r.json())
  assert.deepEqual(fr, JSON.parse(fs.readFileSync(path.join(path.dirname(engine), 'tools', 'fr.json'), 'utf8')))
  // checked as an estimate is: a field the tool has not, a file of another kind, a References tool's prompt replaced
  const refused = await Promise.all([
    cliWith(e, 'draft', '--space', 'image', '--tool', 'character', '--field', 'whom=x'),
    cliWith(e, 'draft', '--space', 'image', '--tool', 'character', '--field', 'who=x', '--in', `references=${at('voice.mp3')}`),
    cliWith(e, 'draft', '--space', 'image', '--tool', 'character', '--raw', '--prompt', 'a troll'),
    cliWith(e, 'draft', '--space', 'image', '--prompt', 'a troll'),
  ])
  assert.deepEqual(refused.map(r => r.code), [1, 1, 1, 1])
  assert.match(refused[0].err, /Character references has no field whom: its fields are who, sheets, style/)
  assert.match(refused[1].err, /Photos takes an image: voice\.mp3 is not one/)
  assert.match(refused[2].err, /writes each sheet's prompt: the subject in its fields/)
  assert.match(refused[3].err, /--tool <tool>/)
  // no page open: written, its composer takes it once opened
  const alone = await cliWith(e, 'draft', '--space', 'image', '--tool', 'free', '--model', 'fake/img', '--prompt', 'a fox')
  assert.match(alone.out, /no dashboard page is open, its composer takes it once opened within the hour/)
  // a page open (it asks for the state): the draft waits for its answer; the model named as the composer does, a file
  // from outside the folder copied into its uploads
  const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pic-')), 'troll.png')
  fs.copyFileSync(at('a.png'), outside)
  const page = setInterval(() => fetch(url + '/api/state').catch(() => {}), 500)
  t.after(() => clearInterval(page))
  await fetch(url + '/api/state')
  const filling = cliWith(e, 'draft', '--space', 'image', '--tool', 'character', '--model', 'fake/img', '--field', 'who=a swamp troll', '--field', 'sheets=Face close-up', '--in', `references=${outside}`, '--ratio', '1:1', '--prompt', 'photoreal')
  const d = await until(() => drafts().image?.tool === 'character' && drafts().image)
  assert.deepEqual([d.model, d.prompt, d.fields, d.params], ['openrouter:fake/img', 'photoreal', { who: 'a swamp troll', sheets: 'Face close-up' }, { aspect_ratio: '1:1' }])
  assert.ok(d.inputs.references[0].startsWith(at('.cache', 'uploads') + path.sep) && fs.existsSync(d.inputs.references[0]), 'copied into the uploads')
  assert.equal((await post('/api/draft', { space: 'image', at: 'another', filled: {} })).code, 400)
  await post('/api/draft', { space: 'image', at: d.at, filled: { price: '$0.08', amount: 0.08, known: true } })
  const filled = await filling
  assert.equal(filled.code, 0, filled.err)
  assert.match(filled.out, /the image composer is filled, nothing generated: \$0\.08\. Once the user says yes: media\.mjs submit --space image --spend 0\.08/)
  // submit: only with the user's yes (--spend); one page takes it, a second is refused; it waits for the jobs
  assert.match((await cliWith(e, 'submit', '--space', 'image')).err, /--spend <amount>/)
  const submitting = cliWith(e, 'submit', '--space', 'image', '--spend', '0.08')
  const s = await until(() => drafts().image?.submit)
  assert.equal(s.spend, 0.08)
  assert.deepEqual([(await post('/api/draft', { space: 'image', at: s.at, claim: true })).code, (await post('/api/draft', { space: 'image', at: s.at, claim: true })).code], [200, 409])
  const job = (await post('/api/generate', { kind: 'image', tool: 'free', model: 'openrouter:fake/img', prompt: 'a fox', fields: {}, inputs: {}, params: {}, confirm: true })).body
  await post('/api/draft', { space: 'image', at: s.at, submitted: { started: job.ids, price: '$0.04' } })
  const out = await submitting
  assert.equal(out.code, 0, out.err)
  assert.match(out.out, /^started from the dashboard \(\$0\.04\): media\/\S+\ndone: \S+out-1\.png · \$[\d.]+/)
  // what the page held back: over the price said (exit 2), or what Generate waits for (exit 1)
  for (const [answer, code, said] of [[{ over: '$0.50' }, 2, /now costs \$0\.50, more than --spend: ask the user again/], [{ blocker: 'Add photos' }, 1, /Generate waits for « Add photos »/]]) {
    const run = cliWith(e, 'submit', '--space', 'image', '--spend', '0.08')
    const again = await until(() => drafts().image?.submit?.at !== s.at && !drafts().image.submit.done && drafts().image.submit)
    await post('/api/draft', { space: 'image', at: again.at, submitted: answer })
    const r = await run
    assert.equal(r.code, code)
    assert.match(r.err, said)
  }
})

test('workspaces: the Default one from the start, new generations join the current one; a timeline in words, rendered, zipped', { timeout: 60000 }, async t => {
  const port = 42500 + Math.floor(Math.random() * 400), url = `http://127.0.0.1:${port}`
  const srv = spawn(process.execPath, [engine, 'serve'], { cwd: home, env: { ...env, MEDIA_GENERATOR_PORT: `${port}`, MEDIA_GENERATOR_CATALOG: path.join(home, 'catalog-server2.json') } })
  t.after(() => srv.kill())
  for (let i = 0; i < 50; i++) { if (await fetch(url + '/__media-generator').then(r => r.ok).catch(() => false)) break; await new Promise(ok => setTimeout(ok, 100)) }
  const post = (p, body) => fetch(url + p, { method: 'POST', body: JSON.stringify(body) }).then(async r => ({ code: r.status, body: await r.json() }))
  const state = () => fetch(url + '/api/state').then(r => r.json())
  const s0 = await state()
  assert.deepEqual([s0.settings.workspace.current, s0.workspaces.find(w => w.slug === 'default').name], ['default', 'Default workspace'])
  // a new one becomes the current one: the agent's generations and the page's imports join it, --workspace picks another
  assert.match((await cli('workspaces', 'new', 'Pub', 'Lulu')).out, /workspace pub-lulu made, and current/)
  const made = await cli('image', '--prompt', 'a red fox', '--model', 'fake/img', '--spend', '1')
  const fox = made.out.match(/→ media\/(\S+)/)[1]
  const other = (await cli('image', '--prompt', 'a cat', '--model', 'fake/img', '--spend', '1', '--workspace', 'default')).out.match(/→ media\/(\S+)/)[1]
  assert.deepEqual([fox, other].map(id => JSON.parse(fs.readFileSync(at('media', id, 'job.json'))).workspaces), [['pub-lulu'], ['default']])
  const imported = {}
  fs.mkdirSync(at('.cache', 'uploads'), { recursive: true })
  for (const f of ['talk.mp4', 'voice.mp3']) {
    const sentFile = at('.cache', 'uploads', `9-${f}`)
    fs.copyFileSync(at(f), sentFile)
    imported[f] = (await post('/api/import', { path: sentFile })).body.id
  }
  const mine = (await state()).media.filter(j => j.workspaces?.includes('pub-lulu')).map(j => j.id)
  assert.deepEqual(mine.toSorted(), [fox, ...Object.values(imported)].toSorted())
  // a new Element is linked to it; an @name cited by one of its generations links its Element too
  await post('/api/elements', { name: 'Fox', type: 'character', paths: two() })
  // or to the one asked, or to none
  await post('/api/elements', { name: 'Owl', type: 'character', paths: two(), workspace: 'default' })
  await post('/api/elements', { name: 'Elk', type: 'character', paths: two(), workspace: null })
  const linked = (await state()).workspaces
  assert.deepEqual([linked.find(w => w.slug === 'pub-lulu').elements, linked.find(w => w.slug === 'default').elements.filter(n => ['Owl', 'Elk'].includes(n))], [['Fox'], ['Owl']])
  // each result's files measured once: size and length
  const talkJob = (await state()).media.find(j => j.id === imported['talk.mp4'])
  assert.deepEqual([talkJob.meta['talk.mp4'].w, talkJob.meta['talk.mp4'].h, Math.round(talkJob.meta['talk.mp4'].dur)], [320, 180, 3])
  // the timeline: kept as it should be (a file out of the folder, a clip on no track are dropped)
  const talk = at('media', imported['talk.mp4'], 'talk.mp4'), voice = at('media', imported['voice.mp3'], 'voice.mp3'), still = at('media', fox, 'out-1.png')
  const timeline = { ratio: null, tracks: [{ id: 'v2', kind: 'video' }, { id: 'v1', kind: 'video' }, { id: 'a1', kind: 'audio' }], clips: [
    { id: 'c1', track: 'v1', path: talk, job: imported['talk.mp4'], at: 0, in: 0.5, out: 2.5, volume: 0.5 },
    { id: 'c2', track: 'v2', path: still, job: fox, at: 1, in: 0, out: 1 },
    { id: 'c3', track: 'a1', path: voice, job: imported['voice.mp3'], at: 0.5, in: 0, out: 1.5 },
    { id: 'c4', track: 'v1', path: '/etc/hosts', job: 'x', at: 3, in: 0, out: 1 },
    { id: 'c5', track: 'nope', path: talk, job: 'x', at: 3, in: 0, out: 1 },
  ] }
  const saved = await post('/api/workspaces', { slug: 'pub-lulu', timeline, rev: 0 })
  const kept = saved.body.workspaces.find(w => w.slug === 'pub-lulu').timeline
  assert.deepEqual([kept.clips.map(c => c.id), kept.rev], [['c1', 'c2', 'c3'], 1])
  // a clip is kept as its generation and file, its path made again on reading (a moved folder keeps its timeline)
  const stored = JSON.parse(fs.readFileSync(at('workspaces', 'pub-lulu', 'workspace.json'))).timeline.clips[0]
  assert.deepEqual([stored.path, stored.file, kept.clips[0].path], [undefined, 'talk.mp4', talk])
  // a page holding an older copy is told, and given the saved one
  const stale = await post('/api/workspaces', { slug: 'pub-lulu', timeline: { ...timeline, clips: [] }, rev: 0 })
  assert.deepEqual([stale.code, stale.body.timeline.rev, stale.body.timeline.clips.length], [409, 1, 3])
  // the clips' pictures: a video's frames side by side, a sound's waveform
  for (const [route, f, w] of [['strip', talk, 20 * 86], ['wave', voice, 2000]]) {
    const r = await fetch(`${url}/api/${route}?path=${encodeURIComponent(f)}`)
    const png = at(`${route}.png`)
    fs.writeFileSync(png, Buffer.from(await r.arrayBuffer()))
    assert.deepEqual([r.headers.get('content-type'), probe(png).streams[0].width], ['image/png', w])
  }
  // the edit in words: the format of its first video, each clip's times, file and sound, the tracks top to bottom
  const edit = (await fetch(`${url}/api/workspaces/pub-lulu/edit`).then(r => r.json())).text
  assert.match(edit, /"Pub Lulu", following its timeline exactly: 16:9, 2\.00 s\./)
  assert.match(edit, /V2 \(video, over V1\):\n- 1\.00–2\.00 {2}.+out-1\.png, a still/)
  assert.match(edit, /V1 \(video, the base\):\n- 0\.00–2\.00 {2}.+talk\.mp4, source 0\.50–2\.50, its sound at 50 %/)
  assert.match(edit, /A1 \(audio\):\n- 0\.50–2\.00 {2}.+voice\.mp3, source 0\.00–1\.50, volume 100 %/)
  // the .zip: its media by medium, its Elements, and with the edit its timeline and the edit in words, no render (read by unzip, missing on Windows: skipped there)
  if (!spawnSync('unzip', ['-v'], { stdio: 'ignore' }).error) {
    const zip = at('pub.zip')
    fs.writeFileSync(zip, Buffer.from(await (await fetch(`${url}/api/workspaces/pub-lulu/zip?edit`)).arrayBuffer()))
    execFileSync('unzip', ['-tq', zip])
    const names = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).trim().split('\n')
    for (const n of [`Pub Lulu/videos/${imported['talk.mp4']}-talk.mp4`, `Pub Lulu/audio/${imported['voice.mp3']}-voice.mp3`, `Pub Lulu/images/${fox}-out-1.png`, 'Pub Lulu/elements/Fox/element.json', 'Pub Lulu/edit/timeline.json', 'Pub Lulu/edit/EDIT.md'])
      assert.ok(names.includes(n), `${n} in ${names.join(', ')}`)
    assert.equal(names.some(n => n.endsWith('.mp4') && n.includes('/edit/')), false)
    assert.match(execFileSync('unzip', ['-p', zip, 'Pub Lulu/edit/EDIT.md'], { encoding: 'utf8' }), new RegExp(`\\.\\./videos/${imported['talk.mp4']}-talk\\.mp4, source 0\\.50`))
    assert.equal(execFileSync('unzip', ['-Z1', fs.writeFileSync(zip, Buffer.from(await (await fetch(`${url}/api/workspaces/pub-lulu/zip`)).arrayBuffer())) ?? zip], { encoding: 'utf8' }).includes('edit/'), false)
  }
  // the CLI shows it to the agent; removed, its media stay and leave it, the Default one is current again and stays
  assert.match((await cli('workspaces', 'show', 'pub-lulu')).out, /Pub Lulu \(pub-lulu, current\): 3 files[\s\S]+elements: @Fox[\s\S]+V1 \(video/)
  assert.equal((await post('/api/workspaces', { slug: 'default', remove: true })).code, 400)
  await post('/api/workspaces', { slug: 'pub-lulu', remove: true })
  const after = await state()
  assert.deepEqual([after.settings.workspace.current, after.workspaces.map(w => w.slug), after.media.find(j => j.id === fox).workspaces], ['default', ['default'], []])
  assert.match((await cli('workspaces')).out, /^\* default {2}Default workspace/m)
})

test('element fields: a Library name of the right type, cited like an @name; the words fold around what is left out', async () => {
  await cli('elements', 'add', 'Max', ...two(), '--type', 'character', '--words', 'a man with a beard')
  await cli('elements', 'add', 'Mug', ...two(), '--type', 'object')
  const prompt = async (...argv) => {
    const r = await cli(...argv, '--estimate')
    assert.equal(r.code, 0, r.err)
    return JSON.parse(r.out).prompt
  }
  assert.equal(await prompt('image', '--tool', 'character-swap', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--field', 'character=Max'),
    'Replace the person in the first image with Max (the character in images 2 to 3, a man with a beard): their face, hair, body and outfit, in the same pose, place and lighting.')
  // a field of one type refuses another (video Face swap: a face); Character swap takes every type, or photos
  assert.match((await cli('video', '--tool', 'face-swap', '--model', 'bytedance/seedance-2.0-mini', '--in', `video=${at('long.mp4')}`, '--field', 'character=Mug', '--estimate')).err, /@Mug is an object, this takes character/)
  assert.match((await cli('image', '--tool', 'character-swap', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--estimate')).err, /Character swap: pick an element of the Library \(--field character=@<name>/)
  assert.match(await prompt('image', '--tool', 'character-swap', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--field', 'character=@Max, @Mug'),
    /^Replace the person in the first image with Max \(the character in images 2 to 3, a man with a beard\), Mug \(the object in images 4 to 5/)
  assert.match((await cli('video', '--tool', 'object-swap', '--model', 'bytedance/seedance-2.0-mini', '--in', `video=${at('long.mp4')}`, '--field', 'old=the mug', '--estimate')).err, /Object swap: pick an element of the Library \(--field element=@<name>, several: "@a, @b"\) or add references/)
  assert.match(await prompt('video', '--tool', 'object-swap', '--model', 'bytedance/seedance-2.0-mini', '--in', `video=${at('long.mp4')}`, '--field', 'old=the red mug', '--field', 'element=@Mug'),
    /^Replace the red mug with Mug \(the object in reference images 1 to 2\), keeping its position/)
  // several Elements of any type, each read by its type, and photos: all of them references after the painted frame
  await cli('elements', 'add', 'Lisbon', ...two(), '--type', 'location', '--words', 'a sunny street')
  assert.match(await prompt('video', '--tool', 'object-swap', '--model', 'bytedance/seedance-2.0-mini', '--in', `video=${at('long.mp4')}`, '--in', `references=${at('a.png')}`, '--field', 'old=the man', '--field', 'element=@Max, @Lisbon'),
    /^Replace the man with Max \(the character in reference images 2 to 3, a man with a beard\), Lisbon \(the place in reference images 4 to 5, a sunny street\) as the setting with the subject of the first reference image, keeping/)
  assert.match(await prompt('video', '--tool', 'object-swap', '--model', 'bytedance/seedance-2.0-mini', '--in', `video=${at('long.mp4')}`, '--in', `references=${at('a.png')}`, '--field', 'old=the man'),
    /^Replace the man with the subject of the first reference image, keeping/)
  assert.match(await prompt('video', '--tool', 'face-swap', '--model', 'bytedance/seedance-2.0-mini', '--in', `video=${at('long.mp4')}`, '--field', 'character=Max', '--field', 'who=the man on the left'),
    /^Replace the face of the person \(the man on the left\) in the video with the face of Max \(the character in reference images 1 to 2, a man with a beard\)\./)
  // Recolor's settings, any of them: an empty one leaves no comma behind
  assert.equal(await prompt('video', '--tool', 'recolor', '--model', 'black-forest-labs/flux-video-edit', '--in', `video=${at('talk.mp4')}`, '--field', 'grade=Teal & orange', '--field', 'items=the jacket becomes yellow (#f5c518)'),
    'Recolor the video: a teal and orange grade, the jacket becomes yellow (#f5c518). Keep the motion, framing, timing, light direction and everything else identical.')
  // New angle's quick angles by label, the relight's presets too
  assert.match(await prompt('image', '--tool', 'new-angle', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--field', 'angle=Left profile'), /new camera position: the camera moved 90° to the left around the subject, at eye level\./)
  assert.match(await prompt('image', '--tool', 'relight', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--field', 'light=Rembrandt'), /^Relight the first image with Rembrandt lighting:/)
})

test('a painted frame: Clean up says nothing of it without one; with one, a model that takes no image names the one that does', async () => {
  const r = await cli('video', '--tool', 'clean-up', '--model', 'black-forest-labs/flux-video-edit', '--in', `video=${at('talk.mp4')}`, '--field', 'what=the man', '--estimate')
  assert.equal(JSON.parse(r.out).prompt, 'Remove the man from the whole video and fill the background naturally. Nothing else changes.')
  const m = await cli('video', '--tool', 'clean-up', '--model', 'black-forest-labs/flux-video-edit', '--in', `video=${at('talk.mp4')}`, '--in', `sketch=${at('a.png')}`, '--field', 'what=the man', '--estimate')
  assert.match(m.err, /takes 0 reference images, this asks for 1: Fake: Seedance takes them \(--model bytedance\/seedance-2.0-mini\)/)
  const v = await cli('video', '--tool', 'inpaint', '--model', 'bytedance/seedance-2.0-mini', '--in', `video=${at('long.mp4')}`, '--in', `sketch=${at('a.png')}`, '--field', 'change=a vase of tulips', '--estimate')
  assert.match(JSON.parse(v.out).prompt, /^In the video, change only the area painted in translucent magenta on the first reference image: put a vase of tulips there/)
  // Seedance takes a video from its shortest duration up, said before anything is sent
  assert.match((await cli('video', '--tool', 'inpaint', '--model', 'bytedance/seedance-2.0-mini', '--in', `video=${at('talk.mp4')}`, '--in', `sketch=${at('a.png')}`, '--field', 'change=tulips', '--estimate')).err,
    /Seedance takes a video of 4 to 5 s, this one is 3\.0 s: trim or extend it/)
  // a source under the model's smallest (Seedance refuses 848×480) goes scaled up just enough, its ratio kept
  const run = await cli('video', '--tool', 'inpaint', '--model', 'bytedance/seedance-2.0-mini', '--in', `video=${at('long.mp4')}`, '--in', `sketch=${at('a.png')}`, '--field', 'change=tulips', '--spend', '1')
  assert.equal(run.code, 0, run.err)
  // Seedance 2.5 edits only at the video's own length (-1), refused by OpenRouter for now, and says so
  const s25 = await cli('video', '--tool', 'inpaint', '--model', 'bytedance/seedance-2.5', '--in', `video=${at('long.mp4')}`, '--in', `sketch=${at('a.png')}`, '--field', 'change=tulips', '--spend', '1')
  assert.match(s25.err, /expected number to be >=1.*Seedance 2\.5 edits a video once OpenRouter accepts duration -1/s)
  const up = fs.readdirSync(at('.cache')).find(f => f.startsWith('min-'))
  const s = probe(at('.cache', up)).streams.find(x => x.codec_type === 'video')
  assert.ok(s.width * s.height >= 100000 && Math.abs(s.width / s.height - 16 / 9) < 0.02, `${s.width}×${s.height}`)
})

test('a keyframe: the frame edited as an image first, then Aleph 2 carries it through the shot', async () => {
  const swap = ['video', '--tool', 'object-swap', '--in', `video=${at('long.mp4')}`, '--field', 'old=the man', '--field', 'element=@Max']
  // Aleph 2 takes no image: without a keyframe it is refused, and a keyframe goes to no other model
  assert.match((await cli(...swap, '--estimate')).err, /Object swap on Aleph 2 takes a keyframe: --frame <seconds>/)
  assert.match((await cli(...swap, '--model', 'bytedance/seedance-2.0-mini', '--in', `keyframe=${at('a.png')}`, '--frame', '1', '--estimate')).err, /a keyframe goes to Aleph 2/)
  assert.match((await cli(...swap, '--frame', '9', '--estimate')).err, /--frame is a time in the video: 0 to 4\.0 s/)
  // the keyframe: the frame at 1 s through Custom edit, the Element's images after it
  const k = JSON.parse((await cli(...swap, '--frame', '1', '--keyframe-model', 'fake/img', '--estimate')).out)
  assert.deepEqual([k.tool, k.model], ['free-edit', 'fake/img'])
  assert.match(k.prompt, /^Replace the man with Max \(the character in images 2 to 3, a man with a beard\), at the same place and size/)
  const made = await cli(...swap, '--frame', '1', '--keyframe-model', 'fake/img', '--spend', '1')
  assert.equal(made.code, 0, made.err)
  const job = JSON.parse(fs.readFileSync(at('media', media().filter(d => d.includes('-free-edit-')).at(-1), 'job.json'), 'utf8'))
  assert.deepEqual([job.kind, job.spec.keyframe.tool, job.spec.keyframe.at], ['image', 'object-swap', 1])
  // then the shot: the video and the keyframe alone, the keyframe under Runway's own parameters at its time
  const keyframe = at('media', job.id, job.outputs[0])
  const shot = await cli(...swap, '--in', `keyframe=${keyframe}`, '--frame', '1', '--spend', '2')
  assert.equal(shot.code, 0, shot.err)
  const body = sent('/api/v1/videos').body
  assert.equal(body.model, 'runway/aleph-2')
  assert.match(body.prompt, /^Replace the man with Max \(the character in the keyframe, a man with a beard\), exactly as the keyframe shows it, its whole look included/)
  assert.deepEqual(body.input_references.map(r => r.type), ['video_url'])
  // the user's own keyframe (an image of theirs) carries the change alone: no Element asked
  const own = JSON.parse((await cli('video', '--tool', 'object-swap', '--in', `video=${at('long.mp4')}`, '--field', 'old=the man', '--in', `keyframe=${at('a.png')}`, '--frame', '2', '--estimate')).out)
  assert.match(own.prompt, /^Replace the man, exactly as the keyframe shows it/)
  const [kf] = body.provider.options.runway.parameters.keyframes
  assert.ok(kf.uri.startsWith('data:image/') && kf.seconds === 1, JSON.stringify(kf).slice(0, 80))
  // each recipe names an image tool or a frame prompt, and only the fields and inputs of its tool
  for (const t of JSON.parse(fs.readFileSync(path.join(path.dirname(engine), 'tools', 'video.json'), 'utf8')).filter(t => t.keyframe)) {
    const keys = new Set(['prompt', ...t.fields.map(f => f.key), ...t.inputs.map(i => i.key)])
    for (const text of [t.keyframe.template, t.keyframe.apply].filter(Boolean)) for (const [, key] of text.matchAll(/\{(\w+)\}/g)) assert.ok(keys.has(key), `${t.id}: {${key}}`)
    assert.ok(t.keyframe.apply && (t.keyframe.template || t.keyframe.tool), t.id)
  }
})

test('inpaint: the matte stays here; the result is laid on the original inside it, the rest keeps its pixels', async () => {
  // the left half painted (white), the original blue, the fake model's image red
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=64x64', '-vf', 'drawbox=x=0:y=0:w=32:h=64:color=white:t=fill', '-frames:v', '1', at('matte.png')])
  const r = await cli('image', '--tool', 'inpaint', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--in', `sketch=${at('a.png')}`, '--in', `matte=${at('matte.png')}`, '--field', 'change=tulips', '--spend', '1')
  assert.equal(r.code, 0, r.err)
  assert.equal(sent('/api/v1/images').body.input_references.length, 2, 'the image and its painted copy, never the matte')
  const id = media().filter(d => d.includes('inpaint')).at(-1)
  assert.deepEqual(JSON.parse(fs.readFileSync(at('media', id, 'job.json'))).outputs, ['out-1.png'])
  assert.ok(fs.existsSync(at('media', id, 'model-1.png')), 'the model\'s own image kept beside')
  const px = (f, x) => [...execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-vf', `crop=1:1:${x}:32,format=rgb24`, '-f', 'rawvideo', '-'])]
  assert.deepEqual(px(at('media', id, 'out-1.png'), 8), px(at('media', id, 'model-1.png'), 8), 'painted: the model\'s')
  assert.deepEqual(px(at('media', id, 'out-1.png'), 56), px(at('a.png'), 56), 'outside: the original\'s')
  assert.notDeepEqual(px(at('a.png'), 8), px(at('media', id, 'model-1.png'), 8))
  // an edit asks its image's ratio: left to itself, a model may answer a square crop of a wide picture
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=green:s=160x90', '-frames:v', '1', at('wide.png')])
  assert.equal((await cli('image', '--tool', 'relight', '--model', 'fake/img', '--in', `image=${at('wide.png')}`, '--spend', '1')).code, 0)
  assert.equal(sent('/api/v1/images').body.aspect_ratio, '16:9')
  // As the model made it: no laying back
  await cli('image', '--tool', 'inpaint', '--model', 'fake/img', '--in', `image=${at('a.png')}`, '--in', `sketch=${at('a.png')}`, '--in', `matte=${at('matte.png')}`, '--field', 'change=tulips', '--field', 'outside=model', '--spend', '1')
  assert.ok(!fs.existsSync(at('media', media().filter(d => d.includes('inpaint')).at(-1), 'model-1.png')))
})

test('local video tools: FPS boost and SDR to HDR by ffmpeg, free and never logged', { timeout: 120000 }, async () => {
  const f = await cli('video', '--tool', 'fps-boost', '--in', `video=${at('talk.mp4')}`, '--field', 'target=60')
  assert.equal(f.code, 0, f.err)
  assert.match(f.out, /cost: free \(done here\)/)
  const rate = (d, key = 'avg_frame_rate') => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', `stream=${key}`, '-of', 'csv=p=0', at('media', d, 'out.mp4')], { encoding: 'utf8' }).trim()
  assert.equal(rate(media().find(d => d.includes('fps-boost'))), '60/1')
  // every frame, the tail too: 3 s at 60 fps
  const frames = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', at('media', media().find(d => d.includes('fps-boost')), 'out.mp4')], { encoding: 'utf8' }).trim()
  assert.equal(frames, '180')
  assert.match((await cli('video', '--tool', 'fps-boost', '--in', `video=${at('media', media().find(d => d.includes('fps-boost')), 'out.mp4')}`, '--field', 'target=30')).err, /already 60 fps/)
  const h = await cli('video', '--tool', 'sdr-to-hdr', '--in', `video=${at('talk.mp4')}`)
  assert.equal(h.code, 0, h.err)
  assert.equal(rate(media().find(d => d.includes('sdr-to-hdr')), 'color_transfer'), 'smpte2084')
  assert.ok(!ledger().some(l => ['fps-boost', 'sdr-to-hdr'].includes(l.tool)))
})

// the vision models are fetched once (media.mjs setup vision): without them, nothing to test here
const vision = path.join(process.env.MEDIA_GENERATOR_VISION_DIR ?? path.join(os.homedir(), '.cache/media-generator/models'), 'birefnet-lite.onnx')
test('depth map and background removal: ONNX models here, the cut-out transparent in WebM and ProRes 4444', { skip: !fs.existsSync(vision) && 'media.mjs setup vision first', timeout: 300000 }, async () => {
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=0.3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', at('short.mp4')])
  const d = await cli('video', '--tool', 'depth-map', '--in', `video=${at('short.mp4')}`)
  assert.equal(d.code, 0, d.err)
  const b = await cli('video', '--tool', 'remove-background', '--in', `video=${at('short.mp4')}`)
  assert.equal(b.code, 0, b.err)
  const id = media().find(x => x.includes('remove-background'))
  assert.deepEqual(JSON.parse(fs.readFileSync(at('media', id, 'job.json'))).outputs, ['out.webm', 'out.mov'])
  assert.equal(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=pix_fmt', '-of', 'csv=p=0', at('media', id, 'out.mov')], { encoding: 'utf8' }).trim(), 'yuva444p12le')
})

test('the setups: every value a setup sets is one of its field\'s options', () => {
  for (const kind of ['image', 'video']) {
    for (const t of JSON.parse(fs.readFileSync(path.join(path.dirname(engine), 'tools', `${kind}.json`), 'utf8')).filter(x => x.presets)) {
      for (const p of t.presets) {
        assert.ok(p.group && p.note, `${t.id} ${p.label}: a group and a line`)
        for (const [k, v] of Object.entries(p.fields)) {
          const f = t.fields.find(x => x.key === k), values = f.options.map(o => (typeof o === 'object' ? o.value : o))
          for (const one of f.type === 'multi' ? v.split(', then ') : [v]) assert.ok(values.includes(one), `${t.id} ${p.label}: ${k}=${one}`)
        }
      }
    }
  }
})

// what each tool forces or needs, every model it names can do: a slip here makes a tool quietly do something else
test('the tools\' models: each in the shipped list, able to run its tool', () => {
  const list = JSON.parse(fs.readFileSync(path.join(path.dirname(engine), 'providers', 'openrouter-models.json'), 'utf8'))
  const kie = JSON.parse(fs.readFileSync(path.join(path.dirname(engine), 'providers', 'kie-models.json'), 'utf8'))
  for (const [kind, router] of [['image', 'image'], ['video', 'video'], ['audio', 'speech']]) {
    for (const t of JSON.parse(fs.readFileSync(path.join(path.dirname(engine), 'tools', `${kind}.json`), 'utf8'))) {
      const needs = t.inputs.filter(i => !i.optional && i.kind !== 'matte')
      // ElevenLabs' own (eleven_…, its music and Scribe) are reached straight: its live test checks them against its API.
      // One list serves both routers: a model Kie alone has (Kling 4.0) is checked by Kie's test
      for (const id of [...(t.models ?? []), ...(t.also ?? [])].filter(x => !/^eleven_/.test(x) && !OWN_MODELS.has(x))) {
        const m = list[router].find(x => x.id === id), at = `${kind}/${t.id}: ${id}`
        assert.ok(m || kie[router].some(x => x.id === id), `${at} is in neither list`)
        if (!m) continue
        if (kind === 'image') {
          if (t.mode === 'edit') assert.notEqual(m.role, 'create', `${at} cannot edit`)
          assert.ok(needs.filter(i => ['image', 'sketch', 'mask'].includes(i.kind)).length <= m.references, `${at}: too few references`)
          if (t.params?.background) assert.ok((m.background ?? []).includes(t.params.background), `${at}: no ${t.params.background} background`)
          if (t.params?.resolution) assert.ok((m.resolutions ?? []).includes(t.params.resolution), `${at}: no ${t.params.resolution}`)
        }
        if (kind === 'video') {
          const video = t.inputs.some(i => i.kind === 'video') && t.local !== 'extend'
          if (video) assert.ok(['edit', 'upscale'].includes(m.role) || Object.keys(m.pricing).some(k => k.includes('with_video_input')) || m.tasks?.includes('edit'), `${at} takes no video`)
          else assert.ok(!['edit', 'upscale'].includes(m.role), `${at} cannot create`)
          for (const f of ['first_frame', 'last_frame']) if (needs.some(i => i.key === f) && m.role !== 'avatar') assert.ok(m.frames.includes(f), `${at}: no ${f}`)
          // Aleph 2 takes no image: on a tool with a keyframe, they make the keyframe
          if ((needs.some(i => ['references', 'sketch'].includes(i.key)) || t.fields.some(f => f.type === 'element' && f.required)) && !(t.keyframe && id === 'runway/aleph-2')) assert.notEqual(m.references, 0, `${at} takes no image`)
        }
        if (kind === 'audio') assert.equal(m.role, { music: 'music' }[t.id] ?? 'speech', at)
      }
    }
  }
})

// a recommended model says why it is (under it in the model list): the tool's own reason, or tools/why.json's
test('every recommended model has its reason', () => {
  const dir = path.dirname(engine), why = JSON.parse(fs.readFileSync(path.join(dir, 'tools', 'why.json'), 'utf8'))
  for (const kind of ['image', 'video', 'audio'])
    for (const t of JSON.parse(fs.readFileSync(path.join(dir, 'tools', `${kind}.json`), 'utf8')))
      for (const id of [...(t.models ?? []), ...(t.kie?.models ?? [])]) assert.ok(t.why?.[id] ?? why[kind][id], `${kind}/${t.id}: no reason for ${id}`)
})
