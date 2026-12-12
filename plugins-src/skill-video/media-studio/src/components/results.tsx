import { useContext, useEffect, useRef, useState } from "react"
import { ArrowRightToLineIcon, AudioLinesIcon, AudioWaveformIcon, BookmarkPlusIcon, Disc3Icon, FastForwardIcon, FolderKanbanIcon, LayersIcon, ListVideoIcon, LoaderCircleIcon, MaximizeIcon, MessageCircleIcon, PauseIcon, PlayIcon, RefreshCwIcon, ScissorsIcon, SparklesIcon, StarIcon, Trash2Icon, TriangleAlertIcon, type LucideIcon } from "lucide-react"
import { toast } from "sonner"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { api, coverOf, elapsed, fileUrl, inputPath, mediaKind, money, outputPath, plain, type Job } from "@/lib/api"
import { textPreview } from "@/lib/text"
import { locale, own, t } from "@/lib/i18n"
import { Viewer } from "@/components/viewer"
import { pictureUrl } from "@/components/layers"
import { Workspaces } from "@/components/inputs"

// timeline: laid on the current workspace's timeline; shot: shown there, where it already is
export type Bridge = "remix" | "animate" | "extend" | "upscale" | "avatar" | "s2v" | "extend-music" | "cover" | "stems" | "element" | "timeline" | "shot" | "final" | "layers"

// what a result leads to, by its medium: the next tool with it as input, or the current workspace's timeline (the
// labels in the dashboard's language: HINTS and the comparisons below take them as they are)
const TIMELINE = { b: "timeline" as const, label: t("Add to timeline"), icon: ListVideoIcon }
export const BRIDGES: Record<string, { b: Bridge; label: string; icon: LucideIcon }[]> = {
  image: [
    { b: "animate", label: t("Animate"), icon: PlayIcon },
    { b: "element", label: t("Make an element"), icon: BookmarkPlusIcon },
    TIMELINE,
  ],
  video: [
    { b: "extend", label: t("Extend"), icon: FastForwardIcon },
    { b: "upscale", label: t("Upscale"), icon: MaximizeIcon },
    TIMELINE,
  ],
  audio: [
    { b: "avatar", label: t("Talking avatar"), icon: MessageCircleIcon },
    { b: "s2v", label: t("Speech to video"), icon: AudioWaveformIcon },
    { b: "element", label: t("Make a voice"), icon: BookmarkPlusIcon },
    TIMELINE,
  ],
}
// a song's own next steps (Kie: Suno's tools take any sound, Stems only the songs Suno made)
export const SONG: { b: Bridge; label: string; icon: LucideIcon; suno?: boolean }[] = [
  { b: "extend-music", label: t("Extend music"), icon: ArrowRightToLineIcon },
  { b: "cover", label: t("Cover"), icon: Disc3Icon },
  { b: "stems", label: t("Stems"), icon: LayersIcon, suno: true },
]
// an action a page adds to its tiles (a workspace's « Remove from workspace »)
// an action on a tile's hover bar: run at once, or a menu of choices to pick from first (Move to workspace)
export type Extra = { label: string; icon: LucideIcon } & ({ run: (job: Job) => void } | { menu: { key: string; label: string; run: (job: Job) => void }[] })
export const REMIX = { label: t("Remix"), icon: RefreshCwIcon }
// a Seedance 2.5 draft (Kie): its final, made from it in 1080p within 7 days
export const FINAL = { label: t("Make the final"), icon: SparklesIcon }
export const isDraft = (j: Job) => j.status === "done" && j.provider === "kie" && (j.params?.options as Record<string, unknown> | undefined)?.draft === true && Date.now() - Date.parse(j.created) < 7 * 864e5
export const SEND = { label: t("Send to edit"), icon: ScissorsIcon }
// what each next step does, under its name (a tile's bubble, the viewer's list)
export const HINTS: Record<string, string> = {
  [t("Remix")]: t("Same settings, open in the composer"),
  [t("Animate")]: t("Make it a video"),
  [t("Make an element")]: t("Keep it in the Library"),
  [t("Make a voice")]: t("Keep it in the Library"),
  [t("Extend")]: t("Continue the shot"),
  [t("Upscale")]: t("Sharper and larger"),
  [t("Talking avatar")]: t("A face speaks it"),
  [t("Speech to video")]: t("An image speaks or sings it"),
  [t("Extend music")]: t("It goes on, in its style"),
  [t("Cover")]: t("The same melody, another style"),
  [t("Stems")]: t("Its voice and instruments apart"),
  [t("Send to edit")]: t("A rush in video-editor"),
  [t("Add to timeline")]: t("After the last shot of the current workspace"),
}

// a tile button's bubble: its name, and under it what it does when there is a hint; nothing in it to click, so it closes
// as the pointer leaves (else a neighbor's bubble would stay over the next button)
function Tip({ label, children }: { label: string; children: React.ReactElement }) {
  return (
    <Tooltip disableHoverableContent>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top" className="flex-col items-start gap-0.5">
        <span className="font-medium">{label}</span>
        {HINTS[label] && <span className="text-background/70">{HINTS[label]}</span>}
      </TooltipContent>
    </Tooltip>
  )
}

export const isRunning = (j: Job) => j.status === "queued" || j.status === "running"
export const firstOutput = (home: string, job: Job) => (job.outputs[0] ? outputPath(home, job, job.outputs[0]) : null)

// what a result cost, as its caption shows it
export function costOf(job: Job, per1000: number | null) {
  const cost = money(job.status === "failed" ? (job.actual ?? 0) : (job.actual ?? job.estimate.amount), job.estimate.unit, per1000)
  return job.provider === "local" ? t("free") : job.status === "failed" ? t("{cost}, failed", { cost }) : job.actual_known ? cost : t("{cost} (est.)", { cost })
}

export function sendToEdit(file: string) {
  const text = `/skill-video:video-editor Use ${file}: make a new video with it, or add it as B-roll to one of my projects. Ask me which.`
  navigator.clipboard.writeText(text).then(() => toast.success(t("Prompt copied"), { description: t("Paste it in your agent to edit with it.") }))
}

// a result's shape: what its file turned out to be (measured once a session), else the ratio it asked for, else its medium's usual
const MEASURED = new Map<string, number>()
const parseRatio = (r: unknown) => {
  const m = typeof r === "string" ? r.match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/) : null
  return m ? +m[1] / +m[2] : null
}
function ratioOf(job: Job, file: string | null) {
  const k = file ? mediaKind(file) : job.kind
  return (file && MEASURED.get(file)) || parseRatio(job.params?.aspect_ratio) || (k === "audio" ? 2.4 : k === "image" ? 1 : k === "other" ? 1.6 : 16 / 9)
}

// the results' row height: tiles keep their ratio and share each row's width, growing at most by a third;
// a portrait one stands a quarter taller, or it would be too narrow to see (and for its buttons)
const ROW = 200
const tileSize = (r: number) => {
  const h = r < 1 ? ROW * 1.25 : ROW
  return { flexGrow: r, flexBasis: r * h, maxWidth: r * h * 1.35 }
}

function day(iso: string) {
  const d = new Date(iso), now = new Date()
  if (d.toDateString() === now.toDateString()) return t("Today")
  if (d.toDateString() === new Date(now.getTime() - 864e5).toDateString()) return t("Yesterday")
  return d.toLocaleDateString(locale(), { weekday: "short", month: "short", day: "numeric", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) })
}

// a generation on its way, where its result will land: its shape, how long so far, its estimate
function Pending({ job, home, per1000 }: { job: Job; home: string; per1000: number | null }) {
  const r = ratioOf(job, null)
  const first = Object.values(job.inputs ?? {}).flat().find((f) => mediaKind(f) === "image")
  return (
    <figure className="flex min-w-0 flex-col gap-1.5" style={tileSize(r)} aria-busy="true">
      <div className="relative overflow-hidden rounded-xl ring-1 ring-space/30" style={{ aspectRatio: r }} title={`${job.note ?? ""} ${t("It keeps going if you close the page.")}`.trim()}>
        {first && <img src={fileUrl(inputPath(home, job, first))} alt="" className="absolute inset-0 size-full object-cover opacity-25 blur-md" />}
        <Skeleton className="absolute inset-0 rounded-none bg-space/12" />
        <div className="relative flex size-full flex-col items-center justify-center gap-1.5 p-3 text-center">
          <LoaderCircleIcon className="size-5 animate-spin text-space" aria-hidden />
          <span className="text-sm font-medium">{job.status === "queued" ? t("Waiting to start") : job.after && job.note?.startsWith("waiting") ? t("Waiting for the first sheet") : t("Generating")}</span>
          {job.started && <span className="text-xs text-muted-foreground tabular-nums">{elapsed(job.started)}</span>}
        </div>
      </div>
      <figcaption className="flex items-baseline justify-between gap-2 px-0.5 text-xs">
        <span className="min-w-0 truncate">
          <span className="font-medium">{own(job.label)}</span> <span className="text-muted-foreground">· {job.name}</span>
        </span>
        {job.provider !== "local" && <span className="font-semibold whitespace-nowrap text-cost tabular-nums">≈ {money(job.estimate.amount, job.estimate.unit, per1000)}</span>}
      </figcaption>
    </figure>
  )
}

// a sound: its words (on its cover when it has one), and a play button on the tile itself
function AudioFace({ job, file }: { job: Job; file: string }) {
  const [playing, setPlaying] = useState(false)
  const audio = useRef<HTMLAudioElement>(null)
  const own = coverOf(job, file), cover = own && file.replace(/[^/]+$/, own), pictured = !!cover
  return (
    <>
      {/* under the tile's own button: a click still opens the viewer */}
      {pictured && <img src={fileUrl(cover!)} alt="" className="pointer-events-none absolute inset-0 size-full object-cover" />}
      <div className={cn("pointer-events-none relative flex size-full items-center gap-3 py-4 pr-5 pl-16", pictured ? "bg-linear-to-r from-black/75 via-black/45 to-black/10" : "bg-linear-to-br from-aud/20 to-aud/5")}>
        <p className={cn("line-clamp-4 text-[15px] leading-snug", pictured ? "text-white drop-shadow" : "text-foreground/90")}>{job.prompt ? `“${job.prompt}”` : job.name}</p>
        <AudioLinesIcon className="absolute top-3 right-3 size-4 text-aud" aria-hidden />
      </div>
      <audio ref={audio} src={fileUrl(file)} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
      <button
        type="button"
        aria-label={playing ? t("Pause") : t("Play")}
        onClick={() => (playing ? audio.current?.pause() : audio.current?.play())}
        className="absolute top-1/2 left-4 z-10 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-aud text-background shadow-lg transition-transform hover:scale-105"
      >
        {playing ? <PauseIcon className="size-4" /> : <PlayIcon className="size-4 translate-x-px" />}
      </button>
    </>
  )
}

// a text file's first words, read once a session (its first 2 KB only)
const TEXTS = new Map<string, string>()

// a text result: its first lines, cut at six so a long text never stretches the tile, and its format
function TextFace({ file }: { file: string }) {
  const [text, setText] = useState(() => TEXTS.get(file) ?? "")
  useEffect(() => {
    if (TEXTS.has(file)) return
    let live = true
    fetch(fileUrl(file), { headers: { Range: "bytes=0-2047" } })
      .then((r) => r.text())
      .then((t) => {
        TEXTS.set(file, textPreview(file, t.replace(/\uFFFD+$/, "")))
        if (live) setText(TEXTS.get(file)!)
      }, () => {})
    return () => {
      live = false
    }
  }, [file])
  const ext = file.split(".").pop()!.toUpperCase()
  return (
    <div className="pointer-events-none relative size-full bg-linear-to-br from-muted to-muted/40 px-4 pt-9 pb-4">
      <p className={cn("line-clamp-6 text-[13px] leading-snug whitespace-pre-line text-foreground/85", ext === "JSON" ? "font-mono text-xs break-all" : "break-words")}>{text}</p>
      <div className="absolute inset-x-0 bottom-0 h-10 bg-linear-to-t from-muted to-transparent" />
      <span className="absolute right-2.5 bottom-2.5 rounded-md bg-foreground/10 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-foreground/70">{ext}</span>
    </div>
  )
}

const overlayButton = "grid size-7 place-items-center rounded-md bg-black/60 text-white backdrop-blur-sm transition-colors hover:bg-black/80"

// a finished (or failed) generation: its media at its own shape, its price, and on hover what comes next
function Tile({
  job,
  home,
  per1000,
  onOpen,
  onBridge,
  extra = [],
}: {
  job: Job
  home: string
  per1000: number | null
  onOpen: () => void
  onBridge: (b: Bridge, job: Job, file: string) => void
  extra?: Extra[]
}) {
  const file = firstOutput(home, job)
  const k = file ? mediaKind(file) : null
  const [r, setR] = useState(() => ratioOf(job, file))
  const [confirm, setConfirm] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const failed = job.status === "failed"
  // already on the current workspace's timeline: its place there (« #2 ») stands for « Add to timeline »
  const shots = useContext(Workspaces).shots, shot = file ? shots[file] : undefined
  const measure = (w: number, h: number) => {
    if (!file || !w || !h) return
    MEASURED.set(file, w / h)
    if (Math.abs(w / h - r) > 0.01) setR(w / h)
  }

  return (
    <figure
      className="group relative flex min-w-0 flex-col gap-1.5 animate-in fade-in-0 zoom-in-[0.98] duration-300"
      style={tileSize(r)}
      onMouseEnter={() => video.current?.play().catch(() => {})}
      onMouseLeave={() => {
        if (!video.current) return
        video.current.pause()
        video.current.currentTime = 0
      }}
    >
      <div className="relative overflow-hidden rounded-xl bg-muted ring-1 ring-foreground/5" style={{ aspectRatio: r }}>
        {failed ? (
          <div className="flex size-full flex-col items-center justify-center gap-2 bg-destructive/10 p-4 text-center text-xs text-destructive">
            <TriangleAlertIcon className="size-5" aria-hidden />
            <span className="line-clamp-3">{plain(job.error ?? t("Failed"))}</span>
          </div>
        ) : k === "image" ? (
          <img
            src={pictureUrl(job, file!)}
            alt={job.prompt}
            loading="lazy"
            onLoad={(e) => measure(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
            className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : k === "video" ? (
          <video
            ref={video}
            src={fileUrl(file!)}
            muted
            loop
            playsInline
            preload="metadata"
            onLoadedMetadata={(e) => measure(e.currentTarget.videoWidth, e.currentTarget.videoHeight)}
            className="size-full object-cover"
          />
        ) : k === "other" ? (
          <TextFace file={file!} />
        ) : null}
        <button type="button" onClick={onOpen} aria-label={t("Open {label}", { label: own(job.label) })} className="absolute inset-0 rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/70 focus-visible:ring-inset" />
        {k === "audio" && !failed && <AudioFace job={job} file={file!} />}
        {k === "video" && <PlayIcon className="pointer-events-none absolute bottom-2 left-2 size-4 text-white drop-shadow transition-opacity group-hover:opacity-0" aria-hidden />}
        {job.outputs.length > 1 && <span className="pointer-events-none absolute top-2 left-2 rounded-md bg-black/60 px-1.5 text-xs text-white">+{job.outputs.length - 1}</span>}
        {job.favorite && <StarIcon className="pointer-events-none absolute top-2 right-2 size-4 fill-current text-cost drop-shadow transition-opacity group-focus-within:opacity-0 group-hover:opacity-0" aria-label={t("Favorite")} />}
        {/* stays shown while one of its menus is open (the menu sits outside the tile) */}
        <div className="pointer-events-none absolute inset-x-2 top-2 flex flex-wrap justify-end gap-1 opacity-0 *:pointer-events-auto transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 has-[[aria-expanded=true]]:opacity-100">
          <Tip label={job.favorite ? t("Unfavorite") : t("Favorite")}>
            <button type="button" aria-label={job.favorite ? t("Remove from favorites") : t("Add to favorites")} onClick={() => api.media(job.id, "favorite")} className={overlayButton}>
              <StarIcon className={cn("size-4", job.favorite && "fill-current text-cost")} />
            </button>
          </Tip>
          {extra.map((x) =>
            "menu" in x ? (
              <DropdownMenu key={x.label}>
                <Tip label={x.label}>
                  <DropdownMenuTrigger asChild>
                    <button type="button" aria-label={x.label} className={overlayButton}>
                      <x.icon className="size-4" />
                    </button>
                  </DropdownMenuTrigger>
                </Tip>
                <DropdownMenuContent align="end" className="min-w-48">
                  <DropdownMenuLabel>{x.label}</DropdownMenuLabel>
                  {x.menu.map((m) => (
                    <DropdownMenuItem key={m.key} onSelect={() => m.run(job)}>
                      <FolderKanbanIcon /> {m.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Tip key={x.label} label={x.label}>
                <button type="button" aria-label={x.label} onClick={() => x.run(job)} className={overlayButton}>
                  <x.icon className="size-4" />
                </button>
              </Tip>
            )
          )}
          <Tip label={t("Delete")}>
            <button type="button" aria-label={t("Delete")} onClick={() => setConfirm(true)} className={overlayButton}>
              <Trash2Icon className="size-4" />
            </button>
          </Tip>
        </div>
        <div className="pointer-events-none absolute inset-x-2 bottom-2 flex flex-wrap-reverse gap-1 opacity-0 *:pointer-events-auto transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
          {[
            // an imported file has nothing to remix
            ...(job.tool === "import" ? [] : [{ ...REMIX, run: () => onBridge("remix", job, file ?? "") }]),
            ...(isDraft(job) ? [{ ...FINAL, run: () => onBridge("final", job, file ?? "") }] : []),
            ...(failed || !k ? [] : (BRIDGES[k] ?? []).map((x) => ({ ...x, run: () => onBridge(x.b, job, file!) }))),
            ...(failed ? [] : [{ ...SEND, run: () => sendToEdit(file!) }]),
          ].map((a) =>
            a.label === TIMELINE.label && shot ? (
              <Tip key={a.label} label={t("{shot} on the timeline: show it", { shot })}>
                <button type="button" aria-label={t("{shot} on the timeline: show it", { shot })} onClick={() => onBridge("shot", job, file!)} className={cn(overlayButton, "w-auto min-w-7 px-1.5 text-xs font-semibold tabular-nums")}>
                  {shot}
                </button>
              </Tip>
            ) : (
              <Tip key={a.label} label={a.label}>
                <button type="button" aria-label={a.label} onClick={a.run} className={overlayButton}>
                  <a.icon className="size-4" />
                </button>
              </Tip>
            )
          )}
        </div>
      </div>
      <figcaption className="flex items-baseline justify-between gap-2 px-0.5 text-xs">
        <span className="min-w-0 truncate" title={`${own(job.label)} · ${job.name}`}>
          <span className="font-medium">{own(job.label)}</span>{" "}
          <span className="text-muted-foreground">· {job.name}{job.by === "agent" ? ` · ${t("by Agent")}` : ""}</span>
        </span>
        <span className={cn("font-semibold whitespace-nowrap tabular-nums", job.provider === "local" || failed ? "text-muted-foreground" : "text-cost")}>{costOf(job, per1000)}</span>
      </figcaption>
      <DeleteDialog job={job} open={confirm} onOpenChange={setConfirm} />
    </figure>
  )
}

export function DeleteDialog({ job, open, onOpenChange, onDeleted }: { job: Job; open: boolean; onOpenChange: (o: boolean) => void; onDeleted?: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>{({ image: t("Delete this image?"), video: t("Delete this video?"), audio: t("Delete this audio?") } as Record<string, string>)[job.kind] ?? t("Delete this {kind}?", { kind: job.kind })}</DialogTitle>
        <DialogDescription>{t("It moves to the folder's .trash, where you can still get it back. Its cost stays in Credits.")}</DialogDescription>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("Cancel")}</Button>
          <Button
            variant="destructive"
            onClick={() => {
              onOpenChange(false)
              api.media(job.id, "delete").then(onDeleted, (e) => toast.error(plain(e.message)))
            }}
          >
            {t("Delete")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// the results by day, newest first: the runs where their results will land, then the finished ones; a click opens the viewer
export function Results({
  jobs,
  home,
  per1000,
  onBridge,
  empty,
  extra,
}: {
  jobs: Job[]
  home: string
  per1000: number | null
  onBridge: (b: Bridge, job: Job, file: string) => void
  empty: React.ReactNode
  extra?: Extra[]
}) {
  const [open, setOpen] = useState<string | null>(null)
  if (!jobs.length) return <>{empty}</>
  const done = jobs.filter((j) => !isRunning(j))
  const days = new Map<string, Job[]>()
  for (const j of [...jobs.filter(isRunning), ...done]) days.set(day(j.created), [...(days.get(day(j.created)) ?? []), j])
  return (
    <div className="flex flex-col gap-7">
      {[...days].map(([label, list]) => (
        <section key={label} className="flex flex-col gap-3" aria-label={label}>
          <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">{label}</h3>
          <div className="flex flex-wrap gap-x-3 gap-y-4">
            {list.map((j) =>
              isRunning(j) ? (
                <Pending key={j.id} job={j} home={home} per1000={per1000} />
              ) : (
                <Tile key={j.id} job={j} home={home} per1000={per1000} onOpen={() => setOpen(j.id)} onBridge={onBridge} extra={extra} />
              )
            )}
            {/* takes the last row's spare room, so its tiles keep the row height */}
            <span style={{ flexGrow: 1e4 }} />
          </div>
        </section>
      ))}
      <Viewer jobs={done} id={open} onId={setOpen} home={home} per1000={per1000} onBridge={onBridge} />
    </div>
  )
}
