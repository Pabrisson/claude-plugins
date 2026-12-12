// ElevenLabs, straight to its API (never through a router), billed in its credits. $ELEVENLABS_API_KEY (the plugin's
// secret); $ELEVENLABS_BASE for the tests' fake server. Its voice changer, dubbing, voice isolation and clones are
// eleven.mjs's. What it makes here:
// - speech: its speech models as GET /v1/models lists them, one voice (text to speech) or several (text to dialogue,
//   Eleven v4 and v3), a character each, half on the models it halves (character_cost_multiplier); each voice with its
//   words' times (captions) and the audio effects of its catalog (a filter, a room, a background)
// - beyond speech, models of the engine's own (GET /v1/models lists none of them): sound effects, Eleven Music (words, or
//   a plan of sections, a sound as reference), music for a video, a song's stems, a voice designed or remixed (3
//   previews, one kept on the account), a transcript (Scribe v2) or the words of a text timed (forced alignment)
import fs from 'node:fs'
import path from 'node:path'
import { srt, wordsOf } from '../lib/captions.js'
import { unzip } from '../lib/unzip.js'

const base = () => (process.env.ELEVENLABS_BASE ?? 'https://api.elevenlabs.io').replace(/\/$/, '')
const key = () => process.env.ELEVENLABS_API_KEY
// MP3 at 128 kb/s: on every plan (192 is the Creator tier's)
const MP3 = 'output_format=mp3_44100_128'

async function call(route, init = {}) {
  if (!key()) throw Object.assign(new Error('no ElevenLabs key: /plugin configure skill-video@pabrisson, or ELEVENLABS_API_KEY'), { status: 401 })
  const r = await fetch(base() + route, { ...init, headers: { 'xi-api-key': key(), ...(typeof init.body === 'string' ? { 'content-type': 'application/json' } : {}), ...init.headers } })
  if (!r.ok) {
    // ElevenLabs' own sentence (detail.message), not its whole JSON
    const text = await r.text(), why = (() => { try { const d = JSON.parse(text).detail; return d?.message ?? (typeof d === 'string' ? d : Array.isArray(d) ? d.map(x => x.msg).join('; ') : null) } catch { return null } })()
    throw Object.assign(new Error(`ElevenLabs ${route.split('?')[0]}: ${r.status} ${why ?? text.slice(0, 200)}`), { status: r.status })
  }
  return r
}
const post = (route, body) => call(route, { method: 'POST', body: JSON.stringify(body) })
// a form of fields and files (a file by its path), its lists as repeated fields
async function form(route, fields) {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) {
    if (x == null || x === '') continue
    if (typeof x === 'object' && x.file) f.append(k, await fs.openAsBlob(x.file), path.basename(x.file))
    else f.append(k, String(x))
  }
  return call(route, { method: 'POST', body: f })
}
// what it billed (its character-cost header), when it says
const billed = r => { const c = r.headers.get('character-cost'); return c != null && c !== '' ? +c : null }
const audioOf = async r => Buffer.from(await r.arrayBuffer())

// what each model takes beyond its list (docs of 2026-10-31): v4 and v4 Turbo only stability and similarity, no speed,
// no style; v3's stability is one of three steps; dialogue on v4 and v3; audio tags on v4, v4 Turbo and v3s;
// Multilingual v2 refuses a language code
const DIALOGUE = ['eleven_v4', 'eleven_v3']
const TAGS = /^eleven_v(3|4)/
const V4 = /^eleven_v4/, V3 = /^eleven_v3/
// a dialogue reads reliably up to 2,000 characters, 10 voices (the API reference)
export const DIALOGUE_MAX = 2000, DIALOGUE_VOICES = 10
const slider = (key, label, min, max, step, value, hint) => ({ key, label, type: 'slider', min, max, step, default: value, hint })
const yes = (key, label, hint, value = false) => ({ key, label, type: 'switch', default: value, hint })
// the audio effects of its catalog, on every voice (they change nothing of the price, 2026-11-02): none by default
const none = { value: 'none', label: 'None' }
const effectOptions = c => (!c ? [] : [
  { key: 'filter_preset_id', label: 'Filter', type: 'select', values: [none, ...c.filter_presets.map(x => ({ value: x.filter_preset_id, label: x.name }))], default: 'none', hint: 'colors the voice: a phone, an old radio' },
  { key: 'environment_id', label: 'Room', type: 'select', values: [none, ...c.environments.map(x => ({ value: x.environment_id, label: x.name }))], default: 'none', hint: 'a reverb, its tail after the words' },
  slider('send_level', 'Reverb', 0, 1, 0.05, 1, 'how much of the voice the room takes'),
  slider('distance', 'Distance', 0, 1, 0.05, 0, 'close to the microphone, to far'),
  { key: 'background_noise_id', label: 'Background', type: 'select', values: [none, ...c.background_noises.map(x => ({ value: x.background_noise_id, label: x.name }))], default: 'none', hint: 'a bed of noise under the voice' },
  slider('pan', 'Pan', -1, 1, 0.05, 0, 'left to right'),
])
const EFFECTS = ['filter_preset_id', 'environment_id', 'send_level', 'distance', 'background_noise_id', 'pan']
function optionsOf(m, catalog) {
  const id = m.model_id
  return [
    V3.test(id)
      ? { key: 'stability', label: 'Stability', type: 'choice', values: [{ value: 0, label: 'Creative', icon: 'sparkles' }, { value: 0.5, label: 'Natural', icon: 'leaf' }, { value: 1, label: 'Robust', icon: 'shield' }], default: 0.5, hint: 'Creative is the most expressive, Robust the steadiest' }
      : slider('stability', 'Stability', 0, 1, 0.05, 0.5, 'lower is more expressive, higher steadier'),
    slider('similarity_boost', 'Similarity', 0, 1, 0.05, 0.75, 'how close to the voice it stays'),
    m.can_use_style && slider('style', 'Style exaggeration', 0, 1, 0.05, 0, 'the voice\'s own style, amplified'),
    !V4.test(id) && slider('speed', 'Speed', 0.7, 1.2, 0.05, 1),
    m.can_use_speaker_boost && yes('use_speaker_boost', 'Speaker boost', 'closer to the voice, a little slower', true),
    id !== 'eleven_multilingual_v2' && (m.languages?.length ?? 0) > 1 && { key: 'language_code', label: 'Language', type: 'select', values: m.languages.map(l => ({ value: l.language_id, label: l.name })), default: '', hint: 'read in this language; Auto follows the text' },
    { key: 'apply_text_normalization', label: 'Numbers and dates', type: 'choice', values: [{ value: 'auto', label: 'Auto', icon: 'sparkles' }, { value: 'on', label: 'Spelled out', icon: 'spell-check' }, { value: 'off', label: 'As written', icon: 'hash' }], default: 'auto' },
    ...effectOptions(catalog),
    // continuity with the words around it (a dialogue: their 100 characters nearest)
    { key: 'previous_text', label: 'Said before', type: 'text', hint: 'the words just before, for its tone to follow on' },
    { key: 'next_text', label: 'Said after', type: 'text', hint: 'the words just after' },
  ].filter(Boolean)
}
// what its API takes that is left out, and why (2026-12-12): everywhere enable_logging (zero retention: Enterprise
// only); text to speech's and dialogue's pronunciation_dictionary_locators (no dictionary of the user's here),
// previous_request_ids and next_request_ids (requests stitched: one job is one request), use_pvc_as_ivc and
// clone_strength (professional voices fine-tuned on v4), output_format (MP3 at 128 kb/s on every plan),
// optimize_streaming_latency (no stream), apply_language_text_normalization (deprecated, 2026-11-17); music's
// finetune_id (finetunes are made in its app), store_for_inpainting (no inpainting tool), a chunk's context_adherence
// (its default, high, keeps the sections together), its plan's source_composition_plan and its upload's
// extract_composition_plan, with_timestamps, with_waveform_visual (an upload is only a sound reference); voice design's
// quality (-1 to 1, its own when unset: not published), stream_previews and its remixing sessions (one design is one
// request); a voice kept's labels, played_not_selected_voice_ids; Scribe's diarization_threshold (0.1 to 0.4, its own
// when unset: not published), use_multi_channel, multichannel_output_style, additional_formats (the SRT is made here),
// entity_detection, entity_redaction, entity_redaction_mode, transcript_edit (30 % more), detect_speaker_roles (agent or
// customer, 10 % more), infer_speaker_names, use_speaker_library (speakers stay Speaker 1, 2…), file_format,
// source_url, cloud_storage_url, token, webhook, webhook_id, webhook_metadata (a file in, its words out)

// beyond speech: each model, what it makes (its role) and its own settings
const LOUDNESS = slider('loudness', 'Loudness', -1, 1, 0.05, 0.5, '0 is about -24 LUFS')
const STRENGTH = slider('prompt_strength', 'Words or reference', 0, 1, 0.05, 0.5, 'with a reference clip: 0 keeps to the clip, 1 to the words')
const SFX = [
  slider('duration_seconds', 'Length', 0, 30, 0.5, 0, '0: its own (50 credits); set, 10 credits a second'),
  yes('loop', 'Loop', 'its end runs seamlessly into its start'),
  slider('prompt_influence', 'Prompt influence', 0, 1, 0.05, 0.3, 'higher follows the words more closely, lower varies more'),
]
// Content Credentials: an MP3 signed as made by AI
const C2PA = yes('sign_with_c2pa', 'Content Credentials', 'the MP3 signed with C2PA as made by AI')
// each option only in the mode it goes with (when): Write takes its own Length field and its sections, a sound as
// reference is Describe's
const MUSIC = v1 => [
  { key: 'length', label: 'Length (s)', type: 'number', min: 0, max: 600, step: 5, default: 30, hint: '0: its own (priced after)', when: { mode: 'describe' } },
  ...(v1 ? [{ ...yes('respect_sections_durations', 'Section lengths kept', 'each section as long as planned; off, the model may adjust them', true), when: { mode: 'write' } }]
    : [{ key: 'condition_strength', label: 'Sound reference', type: 'choice', values: [['low', 'Low', 'signal-low'], ['medium', 'Medium', 'signal-medium'], ['high', 'High', 'signal-high'], ['xhigh', 'Very high', 'signal']].map(([value, label, icon]) => ({ value, label, icon })), default: 'medium', hint: 'with a sound given: how closely it keeps to it', when: { mode: 'describe' } }]),
  C2PA,
]
// Scribe v2's settings, v3's too
const SCRIBE = [
  { key: 'language_code', label: 'Language', type: 'text', hint: 'its code (fr, en); empty: found by itself' },
  yes('diarize', 'Speakers', 'who speaks when, in the text and the captions'),
  { key: 'num_speakers', label: 'How many speakers', type: 'number', min: 0, max: 32, step: 1, default: 0, hint: 'with Speakers: at most so many, 0: found by itself' },
  yes('tag_audio_events', 'Sound events', '(laughter), (applause) in the text'),
  yes('no_verbatim', 'Clean speech', 'no ums, false starts or noises'),
  slider('temperature', 'Variety', 0, 2, 0.1, 0, 'higher reads it more freely; 0: its own'),
]
const MORE = [
  { model: 'eleven_text_to_sound_v2', name: 'Eleven SFX v2', role: 'sound', options: SFX, note: 'deprecated: removed on 2027-03-01, SFX v3 replaces it' },
  { model: 'eleven_text_to_sound_v3', name: 'Eleven SFX v3', role: 'sound', options: SFX },
  // a seed only with a plan (Write, a sound reference)
  { model: 'music_v2_5', name: 'Eleven Music v2.5', role: 'music', options: MUSIC(false), seed: true },
  { model: 'music_v2', name: 'Eleven Music v2', role: 'music', options: MUSIC(false), seed: true },
  { model: 'music_v1', name: 'Eleven Music v1', role: 'music', options: MUSIC(true), seed: true, note: 'deprecated: removed on 2027-01-31, Music v2.5 replaces it' },
  { model: 'eleven_video_to_music', name: 'Eleven Video to Music', role: 'video-music', options: [
    // its music model (music_v1 when unset, as before)
    { key: 'model_id', label: 'Music model', type: 'choice', values: [{ value: 'music_v1', label: 'v1', icon: 'music' }, { value: 'music_v2', label: 'v2', icon: 'music-2' }, { value: 'music_v2_5', label: 'v2.5', icon: 'music-3' }], default: 'music_v1', hint: 'v1 is deprecated (2027-01-31)' },
    yes('add_sfx', 'Sound effects', 'its cues taken from the picture'),
    yes('separate_tracks', 'Separate tracks', 'the music and the effects as two files'),
    yes('use_audio_as_reference', 'Follow its sound', 'the video\'s own sound sets the genre, the tempo and the mood'),
    C2PA,
  ] },
  { model: 'eleven_stem_separation', name: 'Eleven Stem Separation', role: 'stems', options: [
    { key: 'stem_variation_id', label: 'Tracks', type: 'choice', values: [{ value: 'two_stems_v1', label: 'Voice + music', icon: 'split' }, { value: 'six_stems_v1', label: '6 tracks', icon: 'layers' }], default: 'two_stems_v1', hint: '6: vocals, drums, bass, guitar, piano and the rest' },
    C2PA,
  ] },
  { model: 'eleven_ttv_v3', name: 'Eleven Voice Design v3', role: 'design', seed: true, options: [LOUDNESS, slider('guidance_scale', 'Prompt adherence', 0, 10, 0.5, 5, 'higher keeps to the words, too high sounds artificial'), yes('should_enhance', 'Enhance the description', 'ElevenLabs writes it out richer'), STRENGTH] },
  { model: 'eleven_multilingual_ttv_v2', name: 'Eleven Voice Design v2', role: 'design', seed: true, options: [LOUDNESS, slider('guidance_scale', 'Prompt adherence', 0, 10, 0.5, 5, 'higher keeps to the words, too high sounds artificial'), yes('should_enhance', 'Enhance the description', 'ElevenLabs writes it out richer')] },
  { model: 'eleven_voice_remix', name: 'Eleven Voice Remix', role: 'remix', seed: true, options: [LOUDNESS, slider('guidance_scale', 'Prompt adherence', 0, 10, 0.5, 2, 'higher keeps to the words, too high sounds artificial'), STRENGTH] },
  { model: 'scribe_v3', name: 'Scribe v3', role: 'transcribe', seed: true, options: [...SCRIBE,
    { key: 'secondary_language_codes', label: 'Other languages', type: 'text', hint: 'the codes of other languages it may hear (es, de), beside Language' },
    { key: 'numbers_format', label: 'Numbers', type: 'choice', values: [{ value: '', label: 'Its own', icon: 'sparkles' }, { value: 'digits', label: 'Digits', icon: 'hash' }, { value: 'words', label: 'Words', icon: 'type' }], default: '', hint: '42, or forty-two' },
  ] },
  { model: 'scribe_v2', name: 'Scribe v2', role: 'transcribe', seed: true, options: SCRIBE },
]
// its models beyond speech by their ids (music_v2_5, scribe_v2 are ElevenLabs' own too), for the tests of the tools' lists
export const OWN_MODELS = new Set(MORE.map(m => m.model))
// ponytail: ElevenLabs' rates, read on 2026-12-12 (elevenlabs.io/pricing, /pricing/api, its docs and changelog) or
// billed on 2026-11-02, to update when they change: sound effects 10 credits a second, 50 at their own length (billed
// so on 2026-11-02: 0.5 s 5, 2 s 20, its own 50; the 40 a second and 200 its docs and pricing page give are the web
// app's); music 15 a second (« about 900 per minute », its pricing page), a sound reference uploaded as much, the music
// of a video at that rate (no rate of its own published); stems half of it for voice + music, all of it for 6 tracks
// (its blog: « 0.5× generation cost for 2 stems, 1× for 4 »); a transcript 37 a minute since Scribe's price cut of
// 2026-11-17 ($0.20 an hour; Free's 10,000 credits make « 4.5 hours of Scribe batch », its API pricing page: the 67 a
// minute billed on 2026-11-02 came before it), a quarter more with keyterms ($0.050 an hour on $0.20), an alignment
// the same (« same rate as the Speech to Text API »); a voice designed or remixed a credit a character of its text,
// once for its 3 previews
const RATE = { sfx: 10, sfx_auto: 50, music: 15, transcript: 10000 / 270 / 60, keyterms: 1.25 }

// the list, straight from ElevenLabs (a free call): a new model shows by itself; read again once a day by a long-running
// server. A key without models_read (a scoped one) gets the engine's copy of it, its languages named here
const SNAPSHOT = new URL('./elevenlabs-models.json', import.meta.url)
const NAMES = new Intl.DisplayNames(['en'], { type: 'language' })
const named = id => { try { return NAMES.of(id) } catch { return id } }
const snapshot = () => JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8')).models.map(m => ({ ...m, languages: m.languages.map(id => ({ language_id: id, name: named(id) })) }))
export let fromSnapshot = false
let listed = null, at = 0, effects = null
async function list() {
  if (!listed || Date.now() - at > 864e5) {
    at = Date.now()
    listed = call('/v1/models').then(r => r.json(), e => {
      if (![401, 403].includes(e.status)) throw e
      fromSnapshot = true
      return snapshot()
    }).catch(e => { listed = null; throw e })
    // its audio effects (a free call too); none shown when it cannot be read
    effects = call('/v1/audio-effects/catalog').then(r => r.json()).catch(() => null)
  }
  return { models: (await listed).filter(m => m.can_do_text_to_speech), catalog: await effects }
}

// the voice's own settings unless some are asked: only those are sent
const voiceSettings = o => {
  const vs = Object.fromEntries(['stability', 'similarity_boost', 'style', 'speed', 'use_speaker_boost'].filter(k => o[k] != null).map(k => [k, o[k]]))
  return Object.keys(vs).length ? { voice_settings: vs } : {}
}
const audioEffects = o => {
  const e = Object.fromEntries(EFFECTS.filter(k => o[k] != null && o[k] !== 'none').map(k => [k, o[k]]))
  return Object.keys(e).length ? { audio_effects: e } : {}
}
const only = (o, keys) => Object.fromEntries(keys.filter(k => o[k] != null && o[k] !== '').map(k => [k, o[k]]))
// a voice's 3 previews (design, remix): their files, and the ids that keep one
const previews = (j, r) => ({
  files: j.previews.map((p, i) => ({ name: `preview-${i + 1}`, ext: 'mp3', data: Buffer.from(p.audio_base_64, 'base64') })),
  keep: { voices: j.previews.map((p, i) => ({ file: `preview-${i + 1}.mp3`, generated_voice_id: p.generated_voice_id })) }, data: { text: j.text },
  // what it billed, else a credit a character of the text they read (the one it wrote, too)
  cost: billed(r) ?? (j.text ? j.text.length : null),
})

export default {
  id: 'elevenlabs',
  label: 'ElevenLabs',
  unit: 'credits',
  key: () => !!key(),

  // its speech models (with its key), then the others, listed whatever the key: a tool shows them, and says the key is
  // missing
  async models(kind) {
    if (kind !== 'speech') return []
    const { models, catalog } = key() ? await list() : { models: [] }
    return [
      ...models.map(m => ({
        model: m.model_id, name: m.name, lab: 'ElevenLabs', kind, role: 'speech',
        params: { voices: null, clone: 'library', seed: true, dialogue: DIALOGUE.includes(m.model_id), speakers: DIALOGUE.includes(m.model_id) ? DIALOGUE_VOICES : 0, tags: TAGS.test(m.model_id),
          max_chars: m.maximum_text_length_per_request ?? null, options: optionsOf(m, catalog) },
        pricing: { multiplier: (m.model_rates?.character_cost_multiplier ?? 1) * (m.model_rates?.cost_discount_multiplier ?? 1) },
      })),
      ...MORE.map(m => ({ model: m.model, name: m.name, lab: 'ElevenLabs', kind, role: m.role, params: { options: m.options, ...(m.seed ? { seed: true } : {}) }, pricing: {}, ...(m.note ? { note: m.note } : {}) })),
    ]
  },

  // speech: a credit a character (spaces and audio tags too), times the model's multiplier; the others by their seconds
  estimate(kind, m, req = {}) {
    const unknown = why => ({ amount: null, unit: 'credits', known: false, detail: why })
    const secs = s => `${+s.toFixed(1)} s`
    if (m.role === 'speech') {
      const chars = req.text ?? 0, x = m.pricing.multiplier
      return { amount: Math.ceil(chars * x), unit: 'credits', known: true, detail: `${chars} characters${x !== 1 ? ` × ${x}` : ''}` }
    }
    if (m.role === 'sound') return req.seconds
      ? { amount: Math.ceil(req.seconds * RATE.sfx), unit: 'credits', known: true, detail: `${secs(req.seconds)} × ${RATE.sfx} credits` }
      : { amount: RATE.sfx_auto, unit: 'credits', known: true, detail: 'its own length' }
    if (m.role === 'music') {
      if (!req.seconds) return unknown(`per second, ${RATE.music} credits, its length its own`)
      const all = req.seconds + (req.reference ?? 0)
      return { amount: Math.ceil(all * RATE.music), unit: 'credits', known: true, detail: `${secs(req.seconds)}${req.reference ? ` + its ${secs(req.reference)} sound reference` : ''} × ${RATE.music} credits` }
    }
    if (m.role === 'video-music') return req.seconds
      ? { amount: Math.ceil(req.seconds * RATE.music), unit: 'credits', known: true, detail: `${secs(req.seconds)} of video × ${RATE.music} credits, Eleven Music's rate` }
      : unknown(`per second of video, ${RATE.music} credits`)
    if (m.role === 'stems') {
      const x = req.variation === 'six_stems_v1' ? 1 : 0.5
      return req.seconds ? { amount: Math.ceil(req.seconds * RATE.music * x), unit: 'credits', known: true, detail: `${secs(req.seconds)} of song × ${RATE.music * x} credits (${x === 1 ? '6 tracks: a song\'s rate' : 'voice + music: half a song\'s rate'})` }
        : unknown(`per second of song, ${RATE.music * x} credits`)
    }
    if (m.role === 'transcribe') {
      const x = req.keyterms ? RATE.keyterms : 1
      return { amount: Math.ceil((req.seconds ?? 0) * RATE.transcript * x), unit: 'credits', known: true, detail: `${secs(req.seconds ?? 0)} at ${Math.round(RATE.transcript * 60)} credits a minute${x !== 1 ? ', a quarter more with keyterms' : ''}${req.align ? ', a transcript\'s rate' : ''}` }
    }
    // design, remix: its text, once for the 3 previews; one it writes itself is counted after
    return req.chars ? { amount: req.chars, unit: 'credits', known: true, detail: `${req.chars} characters of its text, once for its 3 previews` }
      : unknown('per character of the text it writes (100 to 1,000), once for its 3 previews')
  },

  // one voice, or a dialogue's lines (each its voice); the options as the API names them, its audio effects; the words'
  // times beside the sound (the timed endpoints, the same price). What it billed in its character-cost header
  async speech({ model, text, voice, dialogue, options = {}, seed }) {
    const { stability, similarity_boost, language_code, apply_text_normalization } = options
    const shared = { model_id: model, ...(language_code ? { language_code } : {}), ...(apply_text_normalization ? { apply_text_normalization } : {}), ...(seed != null ? { seed } : {}), ...audioEffects(options) }
    const r = dialogue?.length
      ? await post(`/v1/text-to-dialogue/with-timestamps?${MP3}`, { ...shared,
        inputs: dialogue.map(l => ({ text: l.text, voice_id: l.voice })), settings: { ...(stability != null ? { stability } : {}), ...(similarity_boost != null ? { similarity: similarity_boost } : {}) },
        // a dialogue takes the 100 characters nearest it
        ...(options.previous_text ? { previous_text: options.previous_text.slice(-100) } : {}), ...(options.next_text ? { future_text: options.next_text.slice(0, 100) } : {}) })
      : await post(`/v1/text-to-speech/${encodeURIComponent(voice)}/with-timestamps?${MP3}`, { ...shared, text, ...voiceSettings(options), ...only(options, ['previous_text', 'next_text']) })
    const j = await r.json()
    return { data: Buffer.from(j.audio_base64, 'base64'), format: 'mp3', cost: billed(r), words: wordsOf(j.alignment, j.voice_segments) }
  },

  // beyond speech, by its action: its files (name, ext, data), what it billed, what the job keeps (a voice's ids)
  async audio(req, { progress = () => {} } = {}) {
    const o = req.options ?? {}, one = async (r, name = 'out') => ({ files: [{ name, ext: 'mp3', data: await audioOf(r) }], cost: billed(r) })
    // a ZIP's files by their names (stems, a video's music and effects apart), else the one sound
    const many = async r => {
      const data = await audioOf(r)
      if (data.subarray(0, 2).toString() !== 'PK') return { files: [{ name: 'out', ext: 'mp3', data }], cost: billed(r) }
      return { files: unzip(data).map(f => ({ name: path.parse(f.name).name.replace(/[^\w-]+/g, '_'), ext: path.extname(f.name).slice(1) || 'mp3', data: f.data })), cost: billed(r) }
    }
    if (req.action === 'sound')
      return one(await post(`/v1/sound-generation?${MP3}`, { text: req.text, model_id: req.model, ...(o.duration_seconds ? { duration_seconds: o.duration_seconds } : {}), ...only(o, ['loop', 'prompt_influence']) }))
    if (req.action === 'compose') {
      let plan = req.plan
      // a sound as reference (v2 and v2.5): uploaded (priced as a song of its length), a plan made from the words (free),
      // its first part conditioned on the sound
      if (req.reference) {
        progress('sending the sound reference to ElevenLabs…')
        const { song_id } = await (await form('/v1/music/upload', { file: { file: req.reference.file } })).json()
        progress('planning the music…')
        plan = await (await post('/v1/music/plan', { prompt: req.prompt, model_id: req.model, ...(req.length ? { music_length_ms: req.length * 1000 } : {}) })).json()
        plan.chunks[0] = { ...plan.chunks[0], conditioning_ref: { song_id, range: { start_ms: 0, end_ms: Math.round(req.reference.seconds * 1000) } }, ...(o.condition_strength ? { condition_strength: o.condition_strength } : {}) }
      }
      progress('composing with Eleven Music…')
      const r = await post(`/v1/music?${MP3}`, { model_id: req.model, ...only(o, ['sign_with_c2pa']),
        ...(plan ? { composition_plan: plan, ...(req.seed != null ? { seed: req.seed } : {}), ...(req.model === 'music_v1' ? only(o, ['respect_sections_durations']) : {}) }
          : { prompt: req.prompt, ...(req.length ? { music_length_ms: req.length * 1000 } : {}), ...(req.instrumental ? { force_instrumental: true } : {}) }) })
      const song = r.headers.get('song-id')
      return { ...(await one(r)), ...(song ? { keep: { eleven: { song_id: song } } } : {}) }
    }
    if (req.action === 'video_music')
      return many(await form(`/v1/music/video-to-music?${MP3}`, { videos: { file: req.video }, description: req.description, tags: req.tags, ...only(o, ['model_id', 'add_sfx', 'separate_tracks', 'use_audio_as_reference', 'sign_with_c2pa']) }))
    if (req.action === 'stems') return many(await form(`/v1/music/stem-separation?${MP3}`, { file: { file: req.file }, stem_variation_id: req.variation, ...only(o, ['sign_with_c2pa']) }))
    if (req.action === 'design') {
      const ref = req.reference ? { reference_audio_base64: fs.readFileSync(req.reference).toString('base64') } : {}
      const r = await post(`/v1/text-to-voice/design?${MP3}`, { voice_description: req.description, model_id: req.model, ...(req.text ? { text: req.text } : { auto_generate_text: true }), ...ref,
        ...only(o, ['loudness', 'guidance_scale', 'should_enhance', ...(req.reference ? ['prompt_strength'] : [])]), ...(req.seed != null ? { seed: req.seed } : {}) })
      return previews(await r.json(), r)
    }
    if (req.action === 'remix') {
      const r = await post(`/v1/text-to-voice/${encodeURIComponent(req.voice)}/remix?${MP3}`, { voice_description: req.description, ...(req.text ? { text: req.text } : { auto_generate_text: true }), ...only(o, ['loudness', 'guidance_scale', 'prompt_strength']), ...(req.seed != null ? { seed: req.seed } : {}) })
      return previews(await r.json(), r)
    }
    // a transcript: its text (each speaker's turn on its line when asked), its captions and its words as Scribe gives them;
    // a text's words timed: the same, the text as given
    const text = (name, data) => ({ name, ext: name === 'words' ? 'json' : name === 'captions' ? 'srt' : 'txt', data: Buffer.from(data) })
    if (req.action === 'transcribe') {
      const r = await form('/v1/speech-to-text', { model_id: req.model, file: { file: req.file }, timestamps_granularity: 'word', keyterms: req.keyterms, language_code: o.language_code,
        diarize: !!o.diarize, tag_audio_events: !!o.tag_audio_events, ...(o.no_verbatim ? { no_verbatim: true } : {}), ...(o.diarize && o.num_speakers ? { num_speakers: o.num_speakers } : {}), ...(o.temperature ? { temperature: o.temperature } : {}), seed: req.seed,
        // Scribe v3's own
        numbers_format: o.numbers_format, secondary_language_codes: o.secondary_language_codes?.split(',').map(x => x.trim()).filter(Boolean) })
      const j = await r.json(), words = (j.words ?? []).filter(w => w.type === 'word').map(w => ({ text: w.text, start: w.start, end: w.end, speaker: w.speaker_id }))
      let said = j.text ?? ''
      if (o.diarize) {
        const turns = []
        for (const w of j.words ?? []) {
          if (w.type !== 'spacing' && w.speaker_id !== turns.at(-1)?.who) turns.push({ who: w.speaker_id, text: '' })
          if (turns.length) turns.at(-1).text += w.text
        }
        said = turns.map(t => `Speaker ${+String(t.who).replace(/\D/g, '') + 1}: ${t.text.trim()}`).join('\n\n')
      }
      return { files: [text('transcript', `${said.trim()}\n`), text('captions', srt(words)), text('words', JSON.stringify(j, null, 2))], cost: billed(r) }
    }
    if (req.action === 'align') {
      const r = await form('/v1/forced-alignment', { file: { file: req.file }, text: req.text }), j = await r.json()
      return { files: [text('transcript', `${req.text.trim()}\n`), text('captions', srt(j.words ?? [])), text('words', JSON.stringify(j, null, 2))], cost: billed(r) }
    }
    throw new Error(`ElevenLabs: no action ${req.action}`)
  },

  // a voice designed or remixed kept on the account: its id, for every voice tool
  async keepVoice({ name, description, generated_voice_id }) {
    return (await post('/v1/text-to-voice', { voice_name: name, voice_description: description, generated_voice_id })).json()
  },
}
