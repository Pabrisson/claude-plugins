import { createContext, useContext, useRef, useState } from "react"
import { ArrowDownUpIcon, AudioLinesIcon, BrushIcon, CheckIcon, FolderOpenIcon, LoaderCircleIcon, PauseIcon, PencilIcon, PlayIcon, PlusIcon, ScissorsIcon, SearchIcon, SlidersHorizontalIcon, StarIcon, XIcon } from "lucide-react"
import { toast } from "sonner"
import { cn } from "cn"

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select"
import { api, coverPaths, fileUrl, inWorkspace, mediaKind, outputPath, plain, when, type Input, type Job, type Tool, type Workspace } from "@/lib/api"
import { Chips, Label, valueIcon } from "@/components/chips"
import { activeFilters, factsOf, formatOf, NO_FILTERS, passes, RATIO_CHIPS, RES_CHIPS, SOUND_NAMES, SOUND_TYPES, soundOf, sorted, SORTS, type Filters, type Sort } from "@/lib/filters"
import { SketchDialog } from "@/components/sketch"
import { MaskDialog } from "@/components/mask"
import { CutDialog, secs } from "@/components/cut"
import { own, t } from "@/lib/i18n"

const ACCEPT = { image: "image/*", sketch: "image/*", mask: "image/*", matte: "image/*", overlay: "image/*", video: "video/*", audio: "audio/*", media: "audio/*,video/*" }
// an input drawn in the dashboard: a sketch (marks) or a mask (a painted area)
const drawn = (input: Input) => input.kind === "sketch" || input.kind === "mask"
const fits = (input: Input, file: string) => {
  const k = mediaKind(file)
  return input.kind === "media" ? k === "audio" || k === "video" : drawn(input) ? k === "image" : k === input.kind
}

export async function upload(file: File) {
  return (await api.upload(file, file.name)).path
}

// where a pasted or dropped file goes: the first of the tool's inputs that takes its kind and has room (an input of
// several up to what the model takes)
export function slotFor(tool: Tool, value: Record<string, string[]>, name: string, limits: Record<string, number> = {}) {
  const n = (i: Input) => value[i.key]?.length ?? 0
  return tool.inputs.find((i) => !drawn(i) && fits(i, name) && (i.multiple ? limits[i.key] == null || n(i) < limits[i.key] : !n(i)))
}

// a sound's picture when its job made one (a Suno take's cover), nothing when there is none
export function SoundCover({ path, className }: { path: string; className?: string }) {
  const all = coverPaths(path), [tried, setTried] = useState(0)
  if (tried >= all.length) return null
  return <img key={all[tried]} src={fileUrl(all[tried])} alt="" onError={() => setTried((n) => n + 1)} className={cn("object-cover", className)} />
}

// a file as a small tile: its picture, its first frame, or a sound's cover, else its icon (its name without the time an
// upload put first)
export function Thumb({ path, className }: { path: string; className?: string }) {
  const k = mediaKind(path), name = path.split(/[\\/]/).pop()?.replace(/^\d+-/, "")
  if (k === "image") return <img src={fileUrl(path)} alt={name} className={cn("size-full object-cover", className)} />
  if (k === "video") return <video src={fileUrl(path)} muted preload="metadata" className={cn("size-full object-cover", className)} />
  return (
    <div className={cn("relative flex size-full flex-col items-center justify-center gap-1 bg-muted p-1 text-center text-xs text-muted-foreground", className)}>
      <AudioLinesIcon className="size-5 text-aud" />
      <span className="line-clamp-2 break-all">{name}</span>
      <SoundCover path={path} className="absolute inset-0 size-full" />
    </div>
  )
}

// the tool's inputs: drop or pick a file, take one from the library, draw a sketch
export function InputSlots({
  tool,
  value,
  onChange,
  home,
  media,
  label = true,
  limits = {},
  none,
  fields,
  onField,
  detectObjects,
}: {
  tool: Tool
  value: Record<string, string[]>
  // with the area painted: Grok's segments when it is only the objects picked, else none (null)
  onChange: (v: Record<string, string[]>, extra?: { segments: { task_id: string; indexes: number[] } | null }) => void
  home: string
  media: Job[]
  label?: boolean
  // how many files an input of several may hold on the chosen model, and why none when so
  limits?: Record<string, number>
  none?: string
  // the tool's words, for the field a mask shows under its picture (Put there)
  fields?: Record<string, string>
  onField?: (key: string, v: string) => void
  // Detect objects in the paint dialog of an image (Grok's Segment Map on Kie, free)
  detectObjects?: boolean
}) {
  const [sketch, setSketch] = useState<{ key: string; src: string; path: string; mask: boolean; video?: string } | null>(null)
  const [cut, setCut] = useState<{ key: string; path: string } | null>(null)
  const set = (key: string, files: string[]) => onChange({ ...value, [key]: files })

  // a video just sent (picked, dropped or pasted here or on the composer) opens Edit reference; the inputs it came
  // with (a draft, a pick from the library, a cut) do not
  const [seen, setSeen] = useState(() => new Set(Object.values(value).flat()))
  const fresh = Object.entries(value).flatMap(([key, files]) => files.filter((f) => !seen.has(f)).map((path) => ({ key, path })))
  if (fresh.length) {
    setSeen(new Set([...seen, ...fresh.map((f) => f.path)]))
    const sent = fresh.find((f) => mediaKind(f.path) === "video" && /\/\.cache\/uploads\//.test(f.path) && !f.path.endsWith("-cut.mp4"))
    if (sent) setCut(sent)
  }

  async function openSketch(key: string) {
    let base = value.image?.[0] ?? value.first_frame?.[0]
    const video = value.video?.[0] ?? value.clip?.[0]
    try {
      if (!base && video) base = (await api.frame(video)).path
    } catch (e) {
      return toast.error(plain((e as Error).message))
    }
    if (!base) return toast.error(t("Add the {input} first, then draw on it", { input: own(tool.inputs.find((i) => !drawn(i))?.label)?.toLowerCase() ?? t("image") }))
    const mask = tool.inputs.find((i) => i.key === key)?.kind === "mask"
    setSketch({ key, src: fileUrl(base), path: base, mask, video: mask && !value.image?.[0] && !value.first_frame?.[0] ? video : undefined })
  }

  // the mask being painted: the field it shows and whether it keeps a matte
  const painting = sketch?.mask ? tool.inputs.find((i) => i.key === sketch.key) : undefined
  const wordsField = painting?.field ? tool.fields.find((f) => f.key === painting.field) : undefined

  if (!tool.inputs.length) return null
  return (
    <div className="w-full">
      {label && <Label>{t("Inputs")}</Label>}
      <div className="flex flex-wrap gap-2">
        {tool.inputs.filter((i) => i.kind !== "matte" && i.kind !== "overlay").map((input) => (
          <Slot
            key={input.key}
            input={input}
            files={value[input.key] ?? []}
            onFiles={(f) => (input.overlay ? onChange({ ...value, [input.key]: f, [input.overlay]: [] }) : set(input.key, f))}
            onDraw={() => openSketch(input.key)}
            onCut={(path) => setCut({ key: input.key, path })}
            limit={limits[input.key]}
            none={none}
            library={media.flatMap((j) => (j.status === "done" ? j.outputs.map((o) => ({ path: outputPath(home, j, o), job: j })) : [])).filter((x) => fits(input, x.path))}
          />
        ))}
      </div>
      <MaskDialog
        src={sketch?.mask ? sketch.src : null}
        path={sketch?.path}
        video={sketch?.video}
        matte={!!painting?.matte || !!painting?.bw}
        detect={sketch?.video ? undefined : (painting?.detect ?? (painting?.matte && detectObjects ? "objects" : undefined))}
        words={wordsField && fields && onField ? { label: wordsField.label, placeholder: wordsField.placeholder, value: fields[wordsField.key] ?? "", onChange: (v) => onField(wordsField.key, v) } : undefined}
        onClose={() => setSketch(null)}
        onSave={async (png, matte, found) => {
          const key = sketch!.key, keep = painting?.matte
          setSketch(null)
          // who speaks: the people picked as Kie found them, else the area painted, in black and white
          if (painting?.bw) return onChange({ ...value, [key]: found?.files ?? (matte ? [(await api.upload(matte, "mask.png")).path] : []) })
          const { path } = await api.upload(png, "mask.png")
          // the matte stays here: the engine lays the result back inside it (or sends it as the mask of a model that takes one)
          const kept = matte && keep ? { [keep]: [(await api.upload(matte, "matte.png")).path] } : {}
          onChange({ ...value, [key]: [path], ...kept }, painting?.matte ? { segments: found?.segments ?? null } : undefined)
        }}
      />
      <SketchDialog
        open={!!sketch && !sketch.mask}
        src={sketch?.src ?? null}
        onClose={() => setSketch(null)}
        onSave={async (png, strokes) => {
          const key = sketch!.key, overlay = tool.inputs.find((i) => i.key === key)?.overlay
          setSketch(null)
          const { path } = await api.upload(png, "sketch.png")
          // the strokes alone too, kept for a model that reads them laid over the image (GPT Image 2.6's markup)
          onChange({ ...value, [key]: [path], ...(overlay ? { [overlay]: [(await api.upload(strokes, "marks.png")).path] } : {}) })
        }}
      />
      <CutDialog
        path={cut?.path ?? null}
        onClose={() => setCut(null)}
        onDone={(path) => {
          set(cut!.key, (value[cut!.key] ?? []).map((f) => (f === cut!.path ? path : f)))
          setCut(null)
        }}
      />
    </div>
  )
}

function Slot({
  input,
  files,
  onFiles,
  onDraw,
  onCut,
  library,
  limit,
  none = t("Not on this model"),
}: {
  input: Input
  files: string[]
  onFiles: (f: string[]) => void
  onDraw: () => void
  onCut: (path: string) => void
  library: Pick[]
  limit?: number
  none?: string
}) {
  const picker = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const room = input.multiple ? limit == null || files.length < limit : files.length === 0
  // the files that still fit; those beyond the model's count are left out, said once
  const fit = <T,>(more: T[]) => {
    const left = limit == null ? more.length : Math.max(0, limit - files.length)
    if (more.length > left) toast.warning(t("{n} left out", { n: more.length - left }), { description: t("The model takes {limit} here: remove one to swap it.", { limit: limit! }) })
    return more.slice(0, left)
  }

  async function add(list: FileList | File[]) {
    const take = input.multiple ? fit([...list]) : [...list].slice(0, 1)
    if (!take.length) return
    setBusy(true)
    try {
      const paths = await Promise.all(take.map(upload))
      onFiles(input.multiple ? [...files, ...paths] : paths)
    } catch (e) {
      toast.error(plain((e as Error).message))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {files.map((f, i) => (
        <div key={f} className="flex w-18 flex-col gap-1">
          <div className="group relative size-18 overflow-hidden rounded-lg border">
            <Thumb path={f} />
            <button
              type="button"
              aria-label={t("Remove {input}", { input: own(input.label).toLowerCase() })}
              onClick={() => onFiles(files.filter((_, j) => j !== i))}
              className="absolute top-1 right-1 rounded-full bg-black/60 p-0.5 text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            >
              <XIcon className="size-3.5" />
            </button>
            {mediaKind(f) === "video" && (
              <button
                type="button"
                aria-label={t("Cut or crop the {input}", { input: own(input.label).toLowerCase() })}
                title={t("Cut and crop")}
                onClick={() => onCut(f)}
                className="absolute bottom-1 left-1 rounded-full bg-black/60 p-1 text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
              >
                <ScissorsIcon className="size-3" />
              </button>
            )}
          </div>
          <span className="line-clamp-2 text-center text-xs leading-tight" title={own(input.label)}>{own(input.label)}</span>
        </div>
      ))}
      {!room && input.multiple && limit != null && (
        <div className="flex w-18 flex-col gap-1">
          <div className="grid size-18 place-items-center rounded-lg border border-dashed p-1 text-center text-xs leading-tight text-muted-foreground" title={limit === 0 ? none : t("The model takes {limit} here", { limit })}>
            {limit === 0 && !files.length ? none : t("Full")}
          </div>
          <span className="line-clamp-2 text-center text-xs leading-tight text-muted-foreground">{own(input.label)}</span>
          {(files.length > 0 || limit > 0) && <Count files={files.length} limit={limit} />}
        </div>
      )}
      {room && (
        <div className="flex w-18 flex-col gap-1">
          <div
            onDragOver={(e) => (e.preventDefault(), setOver(true))}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              e.stopPropagation()
              setOver(false)
              if (e.dataTransfer.files.length) add(e.dataTransfer.files)
            }}
            className={cn(
              "relative size-18 rounded-lg border border-dashed text-muted-foreground transition-colors hover:border-space/60 hover:text-space",
              over && "border-space bg-space/10 text-space"
            )}
          >
            {drawn(input) ? (
              <button type="button" onClick={onDraw} className="grid size-full place-items-center rounded-lg" aria-label={own(input.label)} title={input.kind === "mask" ? t("Paint the area on the image") : t("Draw on the image")}>
                {input.kind === "mask" ? <BrushIcon className="size-5" /> : <PencilIcon className="size-5" />}
              </button>
            ) : (
              <button type="button" disabled={busy} onClick={() => picker.current?.click()} className="grid size-full place-items-center rounded-lg" aria-label={t("Add {input}", { input: own(input.label).toLowerCase() })} title={t("Pick a file, drop one here, or paste it")}>
                {busy ? <LoaderCircleIcon className="size-5 animate-spin" /> : <PlusIcon className="size-5" />}
              </button>
            )}
            {!drawn(input) && library.length > 0 && (
              <LibraryPicker input={input} items={library} picked={files} onPick={(f) => onFiles(input.multiple ? (files.includes(f) ? files.filter((x) => x !== f) : [...files, ...fit([f])]) : [f])} />
            )}
            <input ref={picker} type="file" hidden multiple={input.multiple} accept={ACCEPT[input.kind]} onChange={(e) => e.target.files && add(e.target.files)} />
          </div>
          <span className={cn("line-clamp-2 text-center text-xs leading-tight", input.optional ? "text-muted-foreground" : "text-foreground")} title={own(input.label)}>
            {own(input.label)}
          </span>
          {input.multiple && limit != null ? <Count files={files.length} limit={limit} /> : input.optional && <span className="text-center text-xs text-muted-foreground/70">{t("optional")}</span>}
        </div>
      )}
    </>
  )
}

export type Pick = { path: string; job: Job }

// the workspaces a picker lists from, the current one, and where each file is on its timeline (« #2 », « V2 »): the
// App gives them to every picker and result
export const Workspaces = createContext<{ list: Workspace[]; current: string; shots: Record<string, string> }>({ list: [], current: "default", shots: {} })

// how many files an input of several holds, of what the model takes here: red when it holds too many
function Count({ files, limit }: { files: number; limit: number }) {
  return <span className={cn("text-center text-xs tabular-nums", files > limit ? "font-medium text-destructive" : "text-muted-foreground/70")}>{files} / {limit}</span>
}

// a voice in the list: its own play button
// a sound to listen to: a file of the folder, or a URL (an ElevenLabs voice's preview)
export function Listen({ path, src }: { path: string; src?: string }) {
  const [playing, setPlaying] = useState(false)
  const audio = useRef<HTMLAudioElement>(null)
  return (
    <>
      <audio ref={audio} src={src ?? fileUrl(path)} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
      <button
        type="button"
        aria-label={playing ? t("Pause") : t("Listen")}
        onClick={() => (playing ? audio.current?.pause() : audio.current?.play())}
        className="grid size-8 shrink-0 place-items-center rounded-full bg-aud text-background transition-transform hover:scale-105"
      >
        {playing ? <PauseIcon className="size-3.5" /> : <PlayIcon className="size-3.5 translate-x-px" />}
      </button>
    </>
  )
}

// the results an input can take, newest first: pictures and clips as tiles, voices as rows to listen to; the ones in
// the input are checked, a click adds or removes one (replaces it for a single file)
function LibraryPicker({ input, items, picked, onPick }: { input: Input; items: Pick[]; picked: string[]; onPick: (path: string) => void }) {
  const [open, setOpen] = useState(false)
  const pick = (path: string) => {
    onPick(path)
    if (!input.multiple) setOpen(false)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={t("{input} from the library", { input: own(input.label) })} title={t("From the library")} className="absolute right-1 bottom-1 grid size-6 place-items-center rounded-md bg-muted text-muted-foreground hover:text-foreground">
          <FolderOpenIcon className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="right" align="end" sideOffset={8} collisionPadding={12} className="flex max-h-(--radix-popover-content-available-height) w-[min(460px,calc(100vw-2rem))] flex-col gap-0 p-0">
        <LibraryList title={t("{input} from the library", { input: own(input.label) })} items={items} picked={picked} onPick={pick} multiple={input.multiple} />
      </PopoverContent>
    </Popover>
  )
}

const SORT_KEY = "media-generator:sort"
export function useSort() {
  const [sort, setSort] = useState<Sort>(() => {
    try {
      return SORTS.find(([k]) => k === localStorage.getItem(SORT_KEY))?.[0] ?? "newest"
    } catch {
      return "newest"
    }
  })
  const pick = (s: Sort) => {
    setSort(s)
    try {
      localStorage.setItem(SORT_KEY, s)
    } catch {
      /* a private window keeps it for the session */
    }
  }
  return [sort, pick] as const
}
// the sort, as a small select
export function SortSelect({ value, onChange }: { value: Sort; onChange: (s: Sort) => void }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as Sort)}>
      <SelectTrigger size="sm" className="h-7 gap-1 px-2 text-xs" aria-label={t("Sort")}>
        <ArrowDownUpIcon className="size-3.5 text-muted-foreground" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="start">
        {SORTS.map(([k, label]) => (
          <SelectItem key={k} value={k}>{label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
const SMALL = "[&>button]:px-2.5 [&>button]:py-0.5 [&>button]:text-xs"
const MEDIA = { all: t("All"), video: t("Video"), image: t("Image"), audio: t("Audio") }
// the filter chips of a list: a medium when it holds several, then only that medium's (a picture's format and quality,
// a sound's type and file format; none under All), the favorites when there are some. Another medium starts its
// filters afresh
export function FilterChips({ value, onChange, items, kinds = true }: { value: Filters; onChange: (f: Filters) => void; items: { path: string; job: Job }[]; kinds?: boolean }) {
  const media = new Set(items.map((i) => mediaKind(i.path)))
  // the medium whose filters show: the one picked, or the list's only one
  const kind = value.kind !== "all" ? value.kind : media.size === 1 ? [...media][0] : "all"
  const sounds = kind === "audio" ? items.filter((i) => mediaKind(i.path) === "audio") : []
  const types = SOUND_TYPES.filter((t) => sounds.some((i) => soundOf(i.job.tool) === t))
  const formats = [...new Set(sounds.map((i) => formatOf(i.path)))].sort()
  const row = (label: string, chips: React.ReactNode) => (
    <div className="flex items-baseline gap-2">
      <span className="w-20 shrink-0 text-[11px] font-semibold tracking-wider text-foreground/70 uppercase">{label}</span>
      {chips}
    </div>
  )
  return (
    <div className="flex flex-col gap-1.5">
      {kinds && media.size > 1 && row(t("Media"), <Chips options={["all", "video", "image", "audio"] as const} value={value.kind} label={(k) => MEDIA[k]} onChange={(kind) => onChange({ ...NO_FILTERS, kind, favorites: value.favorites })} icon={valueIcon} className={SMALL} />)}
      {(kind === "video" || kind === "image") && (
        <>
          {row(t("Ratio"), <Chips options={RATIO_CHIPS} value={value.ratio} label={(r) => (r === "all" ? t("All") : r === "other" ? t("Other") : r)} onChange={(ratio) => onChange({ ...value, ratio })} icon={valueIcon} className={SMALL} />)}
          {row(t("Resolution"), <Chips options={RES_CHIPS} value={value.res} label={(r) => (r === "all" ? t("All") : r)} onChange={(res) => onChange({ ...value, res })} icon={valueIcon} className={SMALL} />)}
        </>
      )}
      {types.length > 0 && row(t("Type"), <Chips options={["all", ...types]} value={value.type} label={(x) => (x === "all" ? t("All") : SOUND_NAMES[x])} onChange={(type) => onChange({ ...value, type })} icon={valueIcon} className={SMALL} />)}
      {formats.length > 0 && row(t("Format"), <Chips options={["all", ...formats]} value={value.format} label={(f) => (f === "all" ? t("All") : f.toUpperCase())} onChange={(format) => onChange({ ...value, format })} icon={valueIcon} className={SMALL} />)}
      {items.some((i) => i.job.favorite) && row(t("Show"), <Chips options={["all", "favorites"] as const} value={value.favorites ? "favorites" : "all"} label={(o) => (o === "all" ? t("All") : t("Favorites"))} onChange={(o) => onChange({ ...value, favorites: o === "favorites" })} icon={valueIcon} className={SMALL} />)}
    </div>
  )
}

// the results in a picker: the current workspace's first (another one or the whole Library a select away), a search
// on their words, filters folded behind a button, a sort kept in this browser, the list by medium
export function LibraryList({ title, items, picked, onPick, multiple, from }: { title: string; items: Pick[]; picked: string[]; onPick: (path: string) => void; multiple?: boolean; from?: string }) {
  const ws = useContext(Workspaces)
  const [source, setSource] = useState(from ?? ws.current)
  const [filters, setFilters] = useState(NO_FILTERS)
  const [unfolded, setUnfolded] = useState(false)
  const [sort, setSort] = useSort()
  const [q, setQ] = useState("")
  const words = q.trim().toLowerCase()
  const inSource = items.filter((i) => source === "library" || inWorkspace(i.job, source))
  const list = sorted(inSource.filter((i) => passes(i, filters) && (!words || `${i.job.prompt} ${i.job.label} ${i.job.name} ${i.path.split(/[\\/]/).pop()}`.toLowerCase().includes(words))), sort)
  const name = ws.list.find((w) => w.slug === source)?.name
  const active = activeFilters(filters)
  return (
    <>
      <div className="flex flex-col gap-2 border-b px-3 py-2.5">
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{title}</span>
          <span className="block text-xs text-muted-foreground">
            {list.length === 1 ? t("{n} result", { n: 1 }) : t("{n} results", { n: list.length })}
            {multiple ? ` · ${t("pick several")}` : ""}
          </span>
        </span>
        <div className="flex gap-2">
          <InputGroup className="h-8 flex-1">
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Search prompts, tools, files")} aria-label={t("Search the results")} />
          </InputGroup>
          {ws.list.length > 0 && (
            <Select value={source} onValueChange={setSource}>
              <SelectTrigger size="sm" className="max-w-52" aria-label={t("Show the results of")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="end">
                <SelectGroup>
                  <SelectLabel>{t("Workspaces")}</SelectLabel>
                  {ws.list.map((w) => (
                    <SelectItem key={w.slug} value={w.slug}>
                      {w.name}
                      {w.slug === ws.current ? <span className="text-muted-foreground"> · {t("current")}</span> : null}
                    </SelectItem>
                  ))}
                </SelectGroup>
                <SelectSeparator />
                <SelectItem value="library">{t("Whole library")}</SelectItem>
              </SelectContent>
            </Select>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button size="xs" variant={active ? "secondary" : "ghost"} aria-expanded={unfolded} onClick={() => setUnfolded((u) => !u)}>
            <SlidersHorizontalIcon data-icon="inline-start" /> {t("Filters")}{active ? ` · ${active}` : ""}
          </Button>
          <SortSelect value={sort} onChange={setSort} />
          <span className="flex-1" />
          {active > 0 && (
            <Button size="xs" variant="ghost" onClick={() => setFilters(NO_FILTERS)}>
              {t("Clear")}
            </Button>
          )}
        </div>
        {unfolded && <FilterChips value={filters} onChange={setFilters} items={inSource} />}
      </div>
      {!list.length && source !== "library" && !words && !active && items.length > 0 ? (
        <div className="flex flex-col items-center gap-2 px-3 py-8 text-center text-sm text-muted-foreground">
          {t("Nothing from {name} here yet.", { name: name ?? t("this workspace") })}
          <Button size="sm" variant="outline" onClick={() => setSource("library")}>
            {t("Show the whole library")}
          </Button>
        </div>
      ) : (
        <PickList items={list} picked={picked} onPick={onPick} empty={!items.length ? t("Nothing in the library yet.") : words ? t("Nothing matches “{q}”.", { q: q.trim() }) : t("Nothing matches these filters.")} className="max-h-[min(380px,55vh)] min-h-0 flex-1 p-3" />
      )}
    </>
  )
}

// results by medium, videos first: each its own section, titled when the list holds more than one
export const byMedium = <T extends { path: string }>(items: T[]) => ({
  videos: items.filter((i) => mediaKind(i.path) === "video"),
  images: items.filter((i) => mediaKind(i.path) === "image"),
  sounds: items.filter((i) => mediaKind(i.path) === "audio"),
})
export function Section({ title, count, titled, children }: { title: string; count: number; titled: boolean; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      {titled && (
        <h4 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
          {title} <span className="font-normal tabular-nums">· {count}</span>
        </h4>
      )}
      {children}
    </section>
  )
}
// a file's length from what the engine measured
export const lengthLabel = (i: Pick) => {
  const d = factsOf(i).dur
  return d ? `${secs(d)} s` : ""
}

// results to pick from, newest first, by medium: videos at 16:9 with their length, images square, sounds as rows to
// listen to; the ones picked are checked
export function PickList({ items, picked, onPick, empty, className }: { items: Pick[]; picked: string[]; onPick: (path: string) => void; empty: string; className?: string }) {
  const { videos, images, sounds } = byMedium(items), titled = [videos, images, sounds].filter((l) => l.length).length > 1
  const tile = (i: Pick, video: boolean) => {
    const on = picked.includes(i.path)
    return (
      <button
        key={i.path}
        type="button"
        aria-pressed={on}
        aria-label={`${own(i.job.label)}, ${when(i.job.created)}`}
        title={`${own(i.job.label)} · ${when(i.job.created)}`}
        onClick={() => onPick(i.path)}
        className={cn("group/tile relative overflow-hidden rounded-lg bg-muted ring-1 ring-foreground/5 transition outline-none hover:ring-2 hover:ring-space/60 focus-visible:ring-2 focus-visible:ring-ring", video ? "aspect-video" : "aspect-square", on && "ring-2 ring-space")}
      >
        <Thumb path={i.path} />
        {video && <PlayIcon className="absolute bottom-1.5 left-1.5 size-3.5 text-white drop-shadow" />}
        {video && lengthLabel(i) && <span className="absolute right-1.5 bottom-1.5 rounded bg-black/60 px-1 text-[11px] text-white tabular-nums">{lengthLabel(i)}</span>}
        {i.job.favorite && <StarIcon className="absolute top-1.5 left-1.5 size-3.5 fill-current text-cost drop-shadow" />}
        <span className="absolute inset-x-0 bottom-0 truncate bg-linear-to-t from-black/75 to-transparent px-1.5 pt-5 pb-1 text-left text-xs text-white opacity-0 transition-opacity group-hover/tile:opacity-100 group-focus-visible/tile:opacity-100">
          {own(i.job.label)}
        </span>
        {on && <CheckIcon className="absolute top-1.5 right-1.5 size-5 rounded-full bg-space p-0.5 text-space-foreground" />}
      </button>
    )
  }
  return (
    <div className={cn("flex flex-col gap-4 overflow-auto", className)}>
      {!items.length && <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>}
      {videos.length > 0 && (
        <Section title={t("Videos")} count={videos.length} titled={titled}>
          <div className="grid grid-cols-3 gap-2">{videos.map((i) => tile(i, true))}</div>
        </Section>
      )}
      {images.length > 0 && (
        <Section title={t("Images")} count={images.length} titled={titled}>
          <div className="grid grid-cols-4 gap-2">{images.map((i) => tile(i, false))}</div>
        </Section>
      )}
      {sounds.length > 0 && (
        <Section title={t("Audio")} count={sounds.length} titled={titled}>
          <div className="flex flex-col gap-1.5">
            {sounds.map((i) => {
              const on = picked.includes(i.path)
              return (
                <div key={i.path} className={cn("flex items-center gap-2.5 rounded-lg border px-2 py-1.5 transition-colors hover:bg-muted/60", on && "border-space/60 bg-space/10")}>
                  <SoundCover path={i.path} className="size-9 shrink-0 rounded-md" />
                  <Listen path={i.path} />
                  <button type="button" aria-pressed={on} onClick={() => onPick(i.path)} className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-sm">{i.job.prompt || own(i.job.label)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {own(i.job.label)} · {when(i.job.created)}
                      {lengthLabel(i) && ` · ${lengthLabel(i)}`}
                    </span>
                  </button>
                  {on && <CheckIcon className="size-4 shrink-0 text-space" />}
                </div>
              )
            })}
          </div>
        </Section>
      )}
    </div>
  )
}
