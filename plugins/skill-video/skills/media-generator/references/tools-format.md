# The tool catalogs

`engine/tools/image.json`, `video.json` and `audio.json` list the tools. The dashboard's tool picker and the agent read
the same files: a new tool is a new entry, nothing else to code but its French. The dashboard has a French option: every
word it shows of a tool (its `label`, `group`, `description`, a field's or an option's `label`, `placeholder`, `note`,
`section`, `hint`, a preset's, a `why` line, the same in a style list and in a model's `options`) has its French in
`engine/tools/fr.json`, keyed by the English as written. The values, templates and phrases stay English (they go to
the models). `npm test` in the dashboard's sources (`plugins-src/skill-video/media-studio`) lists a word without it.

```json
{
  "id": "dolly-zoom-in",
  "label": "Dolly zoom in",
  "group": "Camera",
  "mode": "create",
  "icon": "zoom-in",
  "description": "Pushes in while zooming out: the background stretches, the subject holds.",
  "inputs": [{ "key": "first_frame", "kind": "image", "label": "Image", "optional": true }],
  "fields": [
    { "key": "subject", "label": "Subject", "type": "text", "placeholder": "the dancer in the red coat" },
    { "key": "speed", "label": "Speed", "type": "choice", "options": ["slow", "steady", "fast"], "default": "steady" }
  ],
  "template": "Dolly zoom on {subject}: the camera dollies in at a {speed} pace… {prompt}",
  "models": ["kwaivgi/kling-v3.0-pro", "bytedance/seedance-2.5"]
}
```

| Key | What it is |
|---|---|
| `id` | Unique in its file, letters, digits and `-` |
| `label`, `description` | What the dashboard shows, in English, sentence case |
| `group` | The picker's group: Custom, Style, Camera, References, Product, VFX, Frames, Characters, Light & color, Retouch, Voice |
| `mode` | `create` or `edit`: the composer's segmented control |
| `icon` | A lucide icon name (kebab-case) |
| `inputs` | The files it takes, in the order they are sent (below) |
| `fields` | The settings the template uses (below) |
| `presets` | Setups that fill several fields at once: `[{ "label": "Noir", "group": "Genre", "note": "Black and white, hard shadows", "fields": { "lens": "…", "grade": "…" } }]`, a searchable list above the fields, grouped, a line each; a pick sets every field the setups touch (those it leaves out back to their default) |
| `template` | The prompt: `{key}` is a field's value (or its default), `{prompt}` the user's own words |
| `models` | Router model ids, recommended first; without it, any model of the kind |
| `also` | Other models it runs on, not recommended: the dashboard lists them under « Other models » (a video edit tool offers no other) |
| `kie` | `{ "models": […], "also": […] }`: its lists when Kie.ai is the active router, for a tool whose models differ there (what Kie lacks, what it does better: Seedance 2.5 edits a video on Kie). Without it the tool keeps `models` and `also`, the models Kie lacks left out. Ids are the same on both routers when the model is |
| `keyframe` | A video edit Aleph 2 carries from one edited frame: `tool` (an image tool, the same fields) or `template` (Custom edit's prompt on the frame, the frame first and the tool's other images after it), `apply` (the shot's prompt naming the keyframe), `required` (Aleph 2 only with a keyframe) |
| `params` | Settings forced for this tool, such as `{ "resolution": "4K" }` or `{ "background": "transparent" }` |
| `local` | Done on the machine: `reframe`, `fps` (frames made by motion, ffmpeg's minterpolate), `hdr` (HDR10 from SDR) with ffmpeg, `depth` and `matte` (`vision.py`, ONNX models fetched once), all free and without a model; `layers` (a split's files made its stack and laid into `out.png`), `layer` (a layer made again put back into its split), `cutout` (Grok's masks applied here, free, no model), `extend` (a frame of the source, then the new shot joined), `expand` (the image padded with gray margins from its `margin` fields, sent at the model's closest ratio), `paste` (an inpaint's result laid back on the original inside its `matte` input, unless the field `outside` is `model`) |
| `provider` | `elevenlabs` for the tools `engine/eleven.mjs` does (change voice, translate, isolate voice). Voice's ElevenLabs models are named by their own ids in `models` (`eleven_v4`), reached straight whichever router is active; the routers' ElevenLabs voices (`elevenlabs/eleven-v4`) listed beside them stand in without its key |
| `action` | A music or sound tool's task (Suno's on Kie: `music`, `extend`, `cover`, `add_vocals`, `add_instrumental`, `replace`, `mashup`, `sounds`, `stems`, `wav`, `timings`, `video`, `midi`, `persona`; `isolate`): media.mjs `audioRequest` builds it, the router's `audio()` runs it. Its models are the ones it names, no others |
| `hidden` | Run from a result's viewer only (a Suno song's WAV, timed lyrics, music video, MIDI, singer), never in the tool list |
| `element` | A References tool: the Element type its sheets make (`character`, `outfit`…), for the dashboard's « Make an element » |
| `one_of` | Keys of which one at least must be given, a field or an input (`["who", "references"]`: words or photos) |
| `routers` | The routers it runs on, when not both (`["kie"]`: Lip sync); the dashboard hides it on another one and the command says to switch |
| `layers` | `false` on a tool that makes no picture to split (Upscale, Remove background, the splits and cut-outs): no « Split into layers » when made |
| `words` | `"optional"`: its words may stay empty, the model finds what to take apart itself (Split into layers, Cut out objects) |

A field or an input may take `when` (`{ "mode": "write", "vocals": "sung" }`): the dashboard shows it only while the
tool's other fields have these values (their defaults count); the engine reads it whatever.

Fields (`type`):
- **choice**: a few `options`, as chips. **select**: a long list, as a searchable button (beside the composer, grouped, a
  line on each). **multi**: several options in the order picked, joined by `, then ` (camera moves).
- **text**, **number** (min, max, step, unit: a slider), **color**. **lines**: words on several lines (a song's lyrics).
  **singer**: a voice of the Library made a Suno singer, its value `@name` (Music's Singer).
- **light**: the lights around the subject, placed on a stage (`lights`: how many at most); its value is the light in
  words. With `options` (presets, each with its `rig` of lights), the dashboard offers Preset and Custom.
- **margin**: Expand's share of the image added on one side (0 to 2), set by the dashboard's frame editor.
- **element**: an Element of the Library, picked in the dashboard (`types`: the Element types it takes); its value is
  `@name` (a name without its @ works on the command line), cited like the words' own: its images join the
  references, the prompt says what and where they are.
- **camera**: New angle's camera, dragged around the subject (seen from above) and up or down (seen from the side),
  closer or farther; its value is words. Its `options` are quick angles, each with its `cam` (`az`, `el`, `zoom`), their
  value written with the dashboard's own words (camera-rig.tsx `camWords`).
- **segments**: the objects Kie finds on the tool's image (Grok's Segment Map, free), ticked; the value is their
  numbers, `0,2` (Cut out detected objects).
- **recolors**: items and their new colors, as rows (`max` of them); the value is « the jacket becomes pale yellow
  (#f5e663); … ».
- `optional: true` on a text field that may stay empty (the read-only prompt then shows no `{key}`); `required: true` on a
  field the tool cannot go without (Object swap's element): the engine and the dashboard stop until it is given.
- **sheets**: a References tool's sheets, as cards to tick; the value is their labels joined by commas (the `default`
  too). Each option adds `ratio`. A generation makes one job per sheet, at its ratio, the first alone, the others
  after it with its image in the `sheet` input (an optional image input the template names with its `phrase`), so a
  remix of one sheet redoes it alone against the first.
- **style**: a look, picked in the dashboard's style gallery (a card per preset, the user's own from the Library under
  « Yours »). `"options": "styles"` takes the shared list of `tools/styles.json` (Restyle and Custom use it; a
  `default` may be one of its labels); without a `default` the field is optional (Custom: a × clears it). A style of
  the Library (`styles/<name>/`, its value is its name) stands for « the last reference image(s): their medium,
  palette… (its words) » in the prompt, and its images go last among the references. A sound style: `"for":
  "music"|"voice"|"sound"` with `"options": "music-styles"`, `"voice-styles"` or `"sound-styles"` (the gallery's sound
  cards, the user's sound styles of that family); its value is the words sent (an action's request reads them like a
  text field), a sound style of the Library its words; `"required": true` drops the ×.
- An option is a value, or `{ "value", "label", "group", "note", "icon" }` (`icon`: a lucide name shown on its chip,
  drawn by the dashboard's `ToolIcon`) (a style adds `swatch`: 3 or 4 colors for its
  card until the user has a result in it, then the card shows that result); `"value": ""` with `"label": "Auto"` leaves the field
  out of the prompt. On the command line, a label stands for its value (`--field light=Silhouette`).
- `phrase` wraps a field's value in the template (`"Shot on {}"`), so an empty one leaves nothing behind.
- `section` puts fields under one heading, the selects as tiles two a row.

Inputs (`kind`):
- **image**: images. For an image model, every image input becomes a reference, in the order of `inputs`, so the
  template can say « the first image », « the second image ». For a video model, `first_frame` and `last_frame` are
  the frames, the others (`references`, `sketch`) references.
- **video**: the source of a video edit, sent as a video reference.
- **audio**: a sound (a talking avatar's voice; a voice to clone with `voice_clips`).
- **sketch**: a picture the user drew on (a frame with marks), sent as an image reference. The template says what
  the marks mean.
- **sketch** on an image tool may name an `overlay` input: the dashboard saves the strokes alone there too, and its
  `markup` words replace its `phrase` when the model takes them as a markup apart (GPT Image 2.6 on Kie); a model that
  takes the image with its object circled (Nano Banana 3 Segment) gets the drawn copy as that.
- **overlay**: the strokes of a sketch alone on a clear picture, kept here, sent only as a model's markup.
- **mask**: the image (or a frame of the video, picked along it) with an area the user painted in translucent magenta
  (brush, eraser, lasso), sent as an image reference. The template names the magenta area. `field`: the field the paint
  dialog shows under the picture (Put there); `matte`: the input that keeps the painted area in black and white.
- **matte**: the painted area, white on black, kept on the machine and never sent (an inpaint with `local: "paste"`).
- **media**: an audio or a video file (ElevenLabs tools).
- `optional: true` when it may be left out, `multiple: true` when it takes several files (the dashboard caps them at
  what the chosen model takes, « 2 / 13 »).
- `phrase`: how the prompt names the input's images, `{}` their place, put where the template says `{key}`:
  `"Match the light of {}."` gives « Match the light of images 2 to 3. », nothing without a file. An image model gets
  every input in order (« the second image »); a video model its `references` and `sketch` apart from its frames
  (« the first reference image »).

A template reads well with any field left empty: the engine drops empty parentheses and folds the punctuation left by
empty fields into one mark (the dashboard's `fill` does the same; its read-only prompt shows a placeholder not filled
yet as `{key}`, never sent). Test a
new tool with `media.mjs <kind> --tool <id> … --estimate`: it prints the filled prompt and the price without
spending.
