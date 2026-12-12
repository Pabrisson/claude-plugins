import { useEffect, useRef, useState } from "react"
import { EyeIcon, EyeOffIcon, GripVerticalIcon, HistoryIcon, LoaderCircleIcon, RefreshCwIcon, RotateCcwIcon, SparklesIcon } from "lucide-react"
import { toast } from "sonner"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Textarea } from "@/components/ui/textarea"
import { api, fileUrl, outputPath, plain, type Job, type Layer, type Model, type Spec, type Stack, type StackChange, type Tool } from "@/lib/api"
import { t } from "@/lib/i18n"
import { Chips, Label } from "@/components/chips"
import { ModelPicker } from "@/components/model-picker"
import { modelsFor } from "@/components/composer"

export const CHECKER = "bg-[repeating-conic-gradient(#222_0_25%,#2c2c2c_0_50%)] bg-size-[24px_24px]"

// a file of a split as the browser must ask it again once its picture changed (out.png is laid again each time)
export const pictureUrl = (job: Job, path: string) => fileUrl(path) + (job.stack ? `&v=${job.stack.rev ?? 0}` : "")

// the image tools of the active router (Split into layers is Kie's only), asked when needed
export function useImageTools(on: boolean) {
  const [tools, setTools] = useState<Tool[] | null>(null)
  useEffect(() => {
    if (on) api.tools().then((all) => setTools(all.image), () => setTools([]))
  }, [on])
  return tools
}

// the page's own copy of a split's stack: a change shows at once, sent to the engine, the engine's copy taken again
// whenever its picture changes (rev)
const applied = (s: Stack, c: StackChange): Stack => {
  const layers = s.layers.map((l) => ({ ...l, ...c.layers?.find((x) => x.id === l.id) }))
  return { ...s, layers: c.order ? c.order.map((id) => layers.find((l) => l.id === id)!) : layers }
}
export function useStack(job: Job) {
  const [local, setLocal] = useState(job.stack)
  const [rev, setRev] = useState(job.stack?.rev)
  if (job.stack?.rev !== rev) {
    setRev(job.stack?.rev)
    setLocal(job.stack)
  }
  const change = (c: StackChange) => {
    if (!local) return
    setLocal(applied(local, c))
    api.layers(job.id, c).catch((e) => (toast.error(plain(e.message)), setLocal(job.stack)))
  }
  return [local, change] as const
}

// a layer's box once moved and scaled (around its own center), in canvas pixels
type Box = [number, number, number, number]
function placed(l: Layer, [cw, ch]: [number, number]): Box {
  const [x1, y1, x2, y2] = l.box ?? [0, 0, cw, ch], cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, s = l.scale || 1
  return [cx + s * (x1 - cx) + l.x, cy + s * (y1 - cy) + l.y, cx + s * (x2 - cx) + l.x, cy + s * (y2 - cy) + l.y]
}
const pct = (v: number, of: number) => `${(v / of) * 100}%`

// the layers shown one over the other at the canvas' ratio, fitted whole; a click picks the top layer there, a drag moves
// it, a corner scales it (around its center), sent once let go
export function LayersStage({ job, home, stack, selected, onSelect, onChange }: { job: Job; home: string; stack: Stack; selected: number | null; onSelect: (id: number | null) => void; onChange: (c: StackChange) => void }) {
  const [cw, ch] = stack.canvas
  const room = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = room.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect(), f = Math.min(r.width / cw, r.height / ch)
      setFit({ w: cw * f, h: ch * f })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [cw, ch])
  // a drag going on: the layer, how (moved or scaled), where it started and from what; live: its place meanwhile
  const drag = useRef<{ id: number; scale: boolean; x: number; y: number; from: Layer; center: { x: number; y: number } } | null>(null)
  const [live, setLive] = useState<Pick<Layer, "id" | "x" | "y" | "scale"> | null>(null)
  const layers = stack.layers.map((l) => (live?.id === l.id ? { ...l, ...live } : l))
  const canvas = useRef<HTMLDivElement>(null)

  const start = (e: React.PointerEvent, l: Layer, scale: boolean) => {
    e.stopPropagation()
    const r = canvas.current!.getBoundingClientRect(), [x1, y1, x2, y2] = placed(l, stack.canvas)
    drag.current = { id: l.id, scale, x: e.clientX, y: e.clientY, from: l, center: { x: r.left + (((x1 + x2) / 2) * fit.w) / cw, y: r.top + (((y1 + y2) / 2) * fit.h) / ch } }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    onSelect(l.id)
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    if (d.scale) {
      const at = Math.hypot(e.clientX - d.center.x, e.clientY - d.center.y), was = Math.hypot(d.x - d.center.x, d.y - d.center.y) || 1
      setLive({ id: d.id, x: d.from.x, y: d.from.y, scale: Math.round(Math.min(10, Math.max(0.05, d.from.scale * (at / was))) * 1000) / 1000 })
    // (a click to pick it shakes a pixel or two: no move under 3 px)
    } else if (live || Math.hypot(e.clientX - d.x, e.clientY - d.y) >= 3) setLive({ id: d.id, x: Math.round(d.from.x + ((e.clientX - d.x) * cw) / fit.w), y: Math.round(d.from.y + ((e.clientY - d.y) * ch) / fit.h), scale: d.from.scale })
  }
  const end = () => {
    if (drag.current && live) onChange({ layers: [live] })
    drag.current = null
    setLive(null)
  }
  // the top layer shown whose box holds the point, else none
  const pick = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect(), px = ((e.clientX - r.left) / fit.w) * cw, py = ((e.clientY - r.top) / fit.h) * ch
    const hit = [...layers].reverse().find((l) => {
      const [x1, y1, x2, y2] = placed(l, stack.canvas)
      return l.shown && px >= x1 && px <= x2 && py >= y1 && py <= y2
    })
    if (hit) start(e, hit, false)
    else onSelect(null)
  }
  const sel = layers.find((l) => l.id === selected && l.shown)
  const box = sel && placed(sel, stack.canvas)

  return (
    <div ref={room} className="relative size-full touch-none select-none" onPointerDown={() => onSelect(null)} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ width: fit.w, height: fit.h }}>
        <div ref={canvas} className={cn("absolute inset-0 overflow-hidden rounded-lg", CHECKER)} onPointerDown={pick}>
          {layers.filter((l) => l.shown).map((l) => {
            const [x1, y1, x2, y2] = l.box ?? [0, 0, cw, ch]
            return (
              <img
                key={l.id}
                src={fileUrl(outputPath(home, job, l.files[l.use]))}
                alt={l.name}
                draggable={false}
                className="pointer-events-none absolute inset-0 size-full"
                style={{ transform: `translate(${pct(l.x, cw)}, ${pct(l.y, ch)}) scale(${l.scale || 1})`, transformOrigin: `${pct((x1 + x2) / 2, cw)} ${pct((y1 + y2) / 2, ch)}` }}
              />
            )
          })}
        </div>
        {sel && box && (
          <div
            className="absolute cursor-move border-2 border-dashed border-white/90 shadow-[0_0_0_1px_rgb(0_0_0/0.5)]"
            style={{ left: pct(box[0], cw), top: pct(box[1], ch), width: pct(box[2] - box[0], cw), height: pct(box[3] - box[1], ch) }}
            onPointerDown={(e) => start(e, sel, false)}
          >
            {(["-top-1.5 -left-1.5 cursor-nwse-resize", "-top-1.5 -right-1.5 cursor-nesw-resize", "-bottom-1.5 -left-1.5 cursor-nesw-resize", "-bottom-1.5 -right-1.5 cursor-nwse-resize"] as const).map((at) => (
              <span key={at} aria-hidden className={cn("absolute size-3 rounded-sm border border-black/50 bg-white", at)} onPointerDown={(e) => start(e, sel, true)} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// the layers, the top one first: each shown or not, its versions, dragged into another order, made again
export function LayersList({ job, home, stack, tools, selected, onSelect, onChange }: { job: Job; home: string; stack: Stack; tools: Tool[] | null; selected: number | null; onSelect: (id: number | null) => void; onChange: (c: StackChange) => void }) {
  const [dragged, setDragged] = useState<number | null>(null)
  const top = [...stack.layers].reverse()
  const drop = (onto: number) => {
    if (dragged == null || dragged === onto) return
    const ids = top.map((l) => l.id).filter((id) => id !== dragged)
    ids.splice(ids.indexOf(onto) + (top.findIndex((l) => l.id === dragged) < top.findIndex((l) => l.id === onto) ? 1 : 0), 0, dragged)
    onChange({ order: ids.reverse() })
  }
  return (
    <div>
      <Label hint={t("drag to reorder, drag on the picture to move")}>{t("Layers")}</Label>
      <ol className="flex flex-col gap-1">
        {top.map((l) => (
          <li
            key={l.id}
            draggable
            onDragStart={() => setDragged(l.id)}
            onDragEnd={() => setDragged(null)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => drop(l.id)}
            onClick={() => onSelect(l.id)}
            className={cn("flex items-center gap-2 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-muted/60", selected === l.id && "bg-muted", dragged === l.id && "opacity-50")}
          >
            <GripVerticalIcon className="size-4 shrink-0 cursor-grab text-muted-foreground" aria-hidden />
            <span className={cn("size-10 shrink-0 overflow-hidden rounded-md", CHECKER, !l.shown && "opacity-40")}>
              <img src={fileUrl(outputPath(home, job, l.files[l.use]))} alt="" className="size-full object-contain" />
            </span>
            <span className="min-w-0 flex-1">
              <span className={cn("block truncate text-sm font-medium", !l.shown && "text-muted-foreground")}>{l.name}</span>
              {l.id === 1 && <span className="block truncate text-xs text-muted-foreground">{t("Background, stays opaque")}</span>}
              {l.files.length > 1 && (
                <Chips
                  className="mt-1 gap-1 [&>button]:px-2 [&>button]:py-0 [&>button]:text-xs"
                  options={l.files.map((_, i) => i)}
                  value={l.use}
                  label={(i) => `v${i + 1}`}
                  icon={() => <HistoryIcon className="size-3" />}
                  onChange={(use) => onChange({ layers: [{ id: l.id, use }] })}
                />
              )}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={l.shown ? t("Hide {name}", { name: l.name }) : t("Show {name}", { name: l.name })}
              title={l.shown ? t("Hide") : t("Show")}
              onClick={(e) => (e.stopPropagation(), onChange({ layers: [{ id: l.id, shown: !l.shown }] }))}
            >
              {l.shown ? <EyeIcon /> : <EyeOffIcon />}
            </Button>
            {/* a layer moved or resized: back to its place and size, the picture laid again */}
            {(l.x || l.y || (l.scale || 1) !== 1) ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("Put {name} back in place", { name: l.name })}
                title={t("Back in place")}
                onClick={(e) => (e.stopPropagation(), onChange({ layers: [{ id: l.id, x: 0, y: 0, scale: 1 }] }))}
              >
                <RotateCcwIcon />
              </Button>
            ) : null}
            <Remake job={job} layer={l} tool={tools?.find((x) => x.id === "edit-layer")} />
          </li>
        ))}
      </ol>
    </div>
  )
}

// a layer made again: its words, a model that keeps a transparent picture, its price; it comes back as its next version
function Remake({ job, layer, tool }: { job: Job; layer: Layer; tool?: Tool }) {
  const [open, setOpen] = useState(false)
  const [prompt, setPrompt] = useState("")
  const [models, setModels] = useState<Model[] | null>(null)
  const [model, setModel] = useState<string | null>(null)
  const [price, setPrice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open && !models) api.models("image").then(setModels, () => setModels([]))
  }, [open, models])
  const { recommended, others } = tool && models ? modelsFor(tool, "image", models) : { recommended: [] as Model[], others: [] as Model[] }
  const chosen = model ?? recommended[0]?.id ?? others[0]?.id ?? null
  const spec: Spec = { kind: "image", tool: "edit-layer", model: chosen ?? undefined, prompt, fields: {}, inputs: {}, params: { layer_of: { job: job.id, id: layer.id } } }
  const key = `${chosen}|${prompt}`
  useEffect(() => {
    if (!open || !chosen) return
    const wait = setTimeout(() => {
      api.estimate({ ...spec, probe: !prompt.trim() }).then((a) => setPrice(a.estimate.known ? a.shown : t("unknown cost")), () => setPrice(null))
    }, 400)
    return () => clearTimeout(wait)
    // (spec is rebuilt each render; key says what it holds)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key])
  async function run(confirm = false) {
    setBusy(true)
    try {
      await api.generate(spec, confirm)
      toast.success(t("Making the layer again"), { description: layer.name })
      setOpen(false)
      setPrompt("")
    } catch (e) {
      const err = e as Error & { status?: number; body?: { shown?: string } }
      if (err.status === 409) toast(t("{label}: {cost} to confirm", { label: layer.name, cost: err.body?.shown ?? t("a cost") }), { action: { label: t("Go on"), onClick: () => run(true) } })
      else toast.error(plain(err.message))
    } finally {
      setBusy(false)
    }
  }
  if (!tool) return null
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t("Make {name} again", { name: layer.name })} title={t("Make this layer again")} onClick={(e) => e.stopPropagation()}>
          <RefreshCwIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="left" align="start" className="flex w-80 flex-col gap-3" onClick={(e) => e.stopPropagation()}>
        <div>
          <p className="text-sm font-medium">{t("Make {name} again", { name: layer.name })}</p>
          <p className="text-xs text-muted-foreground">{layer.id === 1 ? t("The background stays opaque, the other layers stay as they are.") : t("On a transparent background, at its place. The other layers stay as they are.")}</p>
        </div>
        <Textarea autoFocus value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={t("What to change")} aria-label={t("What to change")} className="min-h-20 text-sm" />
        {models ? (
          <ModelPicker kind="image" recommended={recommended} others={others} value={chosen} onChange={setModel} why={tool.why} />
        ) : (
          <LoaderCircleIcon className="size-4 animate-spin text-muted-foreground" />
        )}
        <div className="flex items-center gap-3">
          <span className="flex-1 text-sm font-semibold text-cost tabular-nums">{price}</span>
          <Button disabled={busy || !prompt.trim() || !chosen} onClick={() => run()}>
            {busy ? <LoaderCircleIcon className="animate-spin" /> : <SparklesIcon />} {t("Generate")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
