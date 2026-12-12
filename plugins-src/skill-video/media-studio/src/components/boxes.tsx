import { useRef, useState } from "react"
import { SquareDashedIcon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { fileUrl } from "@/lib/api"
import { t } from "@/lib/i18n"

// an area drawn on the image: its words and its box, x1 y1 x2 y2 in thousandths of the image (Seedream's <bbox>)
export type Area = { label: string; box: [number, number, number, number] }

// areas drawn on the tool's image, each made a layer of its own: the list, and a dialog to draw them by dragging
export function Areas({ image, value, onChange }: { image?: string; value: Area[]; onChange: (v: Area[]) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-col gap-2">
      {value.map((a, i) => (
        <div key={i} className="flex items-center gap-2">
          <SquareDashedIcon className="size-4 shrink-0 text-space" aria-hidden />
          <Input value={a.label} placeholder={t("What it is, e.g. the parrot")} aria-label={t("Area {n}", { n: i + 1 })} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} className="h-8" />
          <Button size="icon-xs" variant="ghost" aria-label={t("Remove area {n}", { n: i + 1 })} onClick={() => onChange(value.filter((_, j) => j !== i))}>
            <XIcon />
          </Button>
        </div>
      ))}
      <Button variant="outline" size="sm" className="self-start" disabled={!image} title={image ? undefined : t("Add the image first, then draw on it")} onClick={() => setOpen(true)}>
        <SquareDashedIcon data-icon="inline-start" /> {value.length ? t("Draw more areas") : t("Draw areas on the image")}
      </Button>
      {image && <AreasDialog open={open} src={fileUrl(image)} onClose={() => setOpen(false)} onSave={(drawn) => (onChange([...value, ...drawn]), setOpen(false))} />}
    </div>
  )
}

function AreasDialog({ open, src, onClose, onSave }: { open: boolean; src: string; onClose: () => void; onSave: (a: Area[]) => void }) {
  const [drawn, setDrawn] = useState<Area[]>([])
  const [drag, setDrag] = useState<{ x: number; y: number; x2: number; y2: number } | null>(null)
  const pad = useRef<HTMLDivElement>(null)
  // the pointer in thousandths of the picture, kept inside it
  const at = (e: React.PointerEvent) => {
    const r = pad.current!.getBoundingClientRect(), k = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1000)
    return { x: k((e.clientX - r.left) / r.width), y: k((e.clientY - r.top) / r.height) }
  }
  const boxOf = (d: { x: number; y: number; x2: number; y2: number }): Area["box"] => [Math.min(d.x, d.x2), Math.min(d.y, d.y2), Math.max(d.x, d.x2), Math.max(d.y, d.y2)]
  const pct = (b: Area["box"]) => ({ left: `${b[0] / 10}%`, top: `${b[1] / 10}%`, width: `${(b[2] - b[0]) / 10}%`, height: `${(b[3] - b[1]) / 10}%` })
  const close = () => (setDrawn([]), onClose())
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-w-3xl">
        <DialogTitle>{t("Draw the areas")}</DialogTitle>
        <DialogDescription>{t("Drag a box around each element to make a layer of its own, then name it.")}</DialogDescription>
        <div
          ref={pad}
          className="relative mx-auto w-fit cursor-crosshair touch-none select-none"
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); const p = at(e); setDrag({ ...p, x2: p.x, y2: p.y }) }}
          onPointerMove={(e) => drag && setDrag({ ...drag, x2: at(e).x, y2: at(e).y })}
          onPointerUp={() => {
            if (drag) { const b = boxOf(drag); if (b[2] - b[0] > 10 && b[3] - b[1] > 10) setDrawn([...drawn, { label: "", box: b }]) }
            setDrag(null)
          }}
        >
          <img src={src} alt="" draggable={false} className="max-h-[60vh] rounded-md" />
          {[...drawn.map((a) => a.box), ...(drag ? [boxOf(drag)] : [])].map((b, i) => (
            <span key={i} className="absolute rounded-sm border-2 border-dashed border-white bg-space/20 shadow-[0_0_0_1px_rgb(0_0_0/0.5)]" style={pct(b)}>
              <span className="absolute -top-5 left-0 rounded bg-black/70 px-1 text-[11px] text-white">{i + 1}</span>
            </span>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={!drawn.length} onClick={() => setDrawn(drawn.slice(0, -1))}>
            {t("Undo")}
          </Button>
          <Button disabled={!drawn.length} onClick={() => (onSave(drawn), setDrawn([]))}>
            {drawn.length === 1 ? t("Add the area") : t("Add {n} areas", { n: drawn.length })}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
