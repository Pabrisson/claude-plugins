// An image split into layers (Split into layers): its stack (job.json's `stack`) names the layer files, and out.png is
// the picture they make, laid by ffmpeg from the layers shown, the bottom one first, each moved and scaled as set. Each
// layer keeps its versions (a layer made again is its v2), the one used named by `use`
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ffmpeg = argv => execFileSync('ffmpeg', ['-y', '-v', 'error', ...argv], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
export const sizeOf = file => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { windowsHide: true })
  .toString().trim().split(',').map(Number)

// where a layer has something: the box of its pixels not clear, on its canvas (the whole canvas for an opaque one)
export function boxOf(file, [w, h]) {
  const r = spawnSync('ffmpeg', ['-v', 'info', '-i', file, '-vf', `scale=${w}:${h},format=rgba,alphaextract,bbox=min_val=16`, '-f', 'null', '-'], { windowsHide: true })
  const m = /x1:(\d+) x2:(\d+) y1:(\d+) y2:(\d+)/.exec(String(r.stderr))
  return m ? [+m[1], +m[3], +m[2] + 1, +m[4] + 1] : null
}

// a layer a model gave cropped to its element (Seedream: its own size, its box on the background in thousandths) laid
// on a clear canvas of the background's size, at its place, so every layer of a stack spans the whole picture
export function placeOn(file, canvas, [x1, y1, x2, y2]) {
  const [w, h] = canvas, px = v => Math.round((v / 1000) * w), py = v => Math.round((v / 1000) * h), tmp = `${file}.placed.png`
  ffmpeg(['-i', file, '-filter_complex', `color=c=black@0:s=${w}x${h},format=rgba[c];[0:v]format=rgba,scale=${Math.max(1, px(x2) - px(x1))}:${Math.max(1, py(y2) - py(y1))}[l];[c][l]overlay=${px(x1)}:${py(y1)}:format=rgb`,
    '-frames:v', '1', '-update', '1', tmp])
  fs.renameSync(tmp, file)
}

// a split's files (the background first) made a stack: its canvas is the first layer's size, each named as the model
// said (Seedream), as the user described it (Nano Banana 3's layer prompts), else by its place
export function stackOf(dir, files, names = []) {
  const canvas = sizeOf(path.join(dir, files[0]))
  return {
    canvas,
    layers: files.map((file, i) => ({ id: i + 1, name: names[i] || (i ? `Element ${i}` : 'Background'), box: boxOf(path.join(dir, file), canvas), files: [file], use: 0, shown: true, x: 0, y: 0, scale: 1 })),
  }
}

// the picture of the layers shown, on a clear canvas: each brought to the canvas (a layer made again may come at another
// size), scaled around its box's center, then moved
export function compose(dir, stack, out = path.join(dir, 'out.png')) {
  const [w, h] = stack.canvas, shown = stack.layers.filter(l => l.shown)
  let graph = `color=c=black@0:s=${w}x${h},format=rgba[c0]`
  shown.forEach((l, i) => {
    const s = +l.scale || 1, [x1, y1, x2, y2] = l.box ?? [0, 0, w, h], cx = (x1 + x2) / 2, cy = (y1 + y2) / 2
    const x = Math.round((+l.x || 0) + cx * (1 - s)), y = Math.round((+l.y || 0) + cy * (1 - s))
    graph += `;[${i}:v]format=rgba,scale=${w}:${h}${s !== 1 ? `,scale=${Math.max(1, Math.round(w * s))}:${Math.max(1, Math.round(h * s))}` : ''}[l${i}];[c${i}][l${i}]overlay=${x}:${y}:format=rgb[c${i + 1}]`
  })
  ffmpeg([...shown.flatMap(l => ['-i', path.join(dir, l.files[l.use])]), '-filter_complex', graph, '-map', `[c${shown.length}]`, '-frames:v', '1', '-update', '1', out])
  // (its revision: the page asks the picture again when it changes)
  stack.rev = (stack.rev ?? 0) + 1
  return out
}

// a layer made again, brought to its canvas: its next version, used at once
export function addVersion(dir, stack, id, made) {
  const l = stack.layers.find(x => x.id === id)
  if (!l) throw new Error(`no layer ${id}`)
  const file = `layer-${id}-v${l.files.length + 1}.png`
  ffmpeg(['-i', made, '-vf', `format=rgba,scale=${stack.canvas[0]}:${stack.canvas[1]}`, '-frames:v', '1', '-update', '1', path.join(dir, file)])
  l.files.push(file)
  l.use = l.files.length - 1
  l.box = boxOf(path.join(dir, file), stack.canvas) ?? l.box
  return file
}

// the changes the dashboard or the command asks: which layers show, which version each uses, their order (bottom
// first), each one's place and size; anything else in the stack stays
export function change(stack, { order, layers = [] } = {}) {
  const byId = new Map(stack.layers.map(l => [l.id, l]))
  for (const c of layers) {
    const l = byId.get(+c.id)
    if (!l) throw Object.assign(new Error(`no layer ${c.id}: the layers are ${[...byId.keys()].join(', ')}`), { code: 1 })
    if (c.shown != null) l.shown = !!c.shown
    if (c.use != null) {
      if (!(Number.isInteger(+c.use) && +c.use >= 0 && +c.use < l.files.length)) throw Object.assign(new Error(`layer ${l.id} has ${l.files.length} version${l.files.length === 1 ? '' : 's'}`), { code: 1 })
      l.use = +c.use
    }
    for (const k of ['x', 'y']) if (c[k] != null) l[k] = Math.round(+c[k] || 0)
    if (c.scale != null) l.scale = Math.min(10, Math.max(0.05, +c.scale || 1))
    if (c.name != null && String(c.name).trim()) l.name = String(c.name).trim().slice(0, 80)
  }
  if (order) {
    const ids = order.map(Number)
    if (ids.length !== byId.size || ids.some(id => !byId.has(id)) || new Set(ids).size !== ids.length) throw Object.assign(new Error(`the order names each layer once: ${[...byId.keys()].join(', ')}`), { code: 1 })
    stack.layers = ids.map(id => byId.get(id))
  }
  return stack
}

// one writer at a time on a stack: two layers made again at once, or the page moving one meanwhile
// ponytail: a lock folder polled every 50 ms, given up on after 30 s (a crashed holder); a real lock if it ever waits
export async function locked(dir, fn) {
  const lock = path.join(dir, '.layers.lock')
  for (let t = 0; ; t += 50) {
    try { fs.mkdirSync(lock); break } catch (e) {
      if (e.code !== 'EEXIST') throw e
      if (t > 30e3) { fs.rmSync(lock, { recursive: true, force: true }); continue }
      await new Promise(ok => setTimeout(ok, 50))
    }
  }
  try { return await fn() } finally { fs.rmSync(lock, { recursive: true, force: true }) }
}
