import { useState } from "react"
import { LoaderCircleIcon, ScanSearchIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/chips"
import { api, fileUrl, plain, type Field } from "@/lib/api"
import { own, t } from "@/lib/i18n"

// the objects Kie finds on the tool's image (Grok's Segment Map, free), each picked by its number: Cut out detected
// objects cuts those out here. Its value: their numbers, "0,2"
export function ObjectsField({ field: f, image, value, onChange }: { field: Field; image?: string; value?: string; onChange: (v: string) => void }) {
  const [found, setFound] = useState<{ image: string; list: { index: number; name: string; path: string }[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const picked = new Set(String(value ?? "").split(",").filter((x) => x.trim()).map(Number))
  const list = found && found.image === image ? found.list : null
  async function find() {
    if (!image) return
    setBusy(true)
    try {
      const r = await api.segments(image)
      setFound({ image, list: r.segments })
      if (!r.segments.length) toast.info(t("Nothing found on this picture"))
    } catch (e) {
      toast.error(plain((e as Error).message))
    } finally {
      setBusy(false)
    }
  }
  const toggle = (i: number) => onChange([...(picked.has(i) ? [...picked].filter((x) => x !== i) : [...picked, i])].sort((a, b) => a - b).join(","))
  return (
    <div>
      <Label hint={list ? t("{n} picked", { n: picked.size }) : undefined}>{own(f.label)}</Label>
      {!list ? (
        <Button variant="outline" size="sm" disabled={!image || busy} title={image ? t("Grok's Segment Map on Kie, free") : t("Add the image first")} onClick={find}>
          {busy ? <LoaderCircleIcon className="animate-spin" /> : <ScanSearchIcon />} {t("Detect objects")}
        </Button>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {list.map((s) => (
            <label key={s.index} className="flex cursor-pointer items-center gap-2 rounded-lg border p-1.5 text-sm hover:bg-muted/40 has-[[data-state=checked]]:border-space/50 has-[[data-state=checked]]:bg-space/10">
              <Checkbox checked={picked.has(s.index)} onCheckedChange={() => toggle(s.index)} aria-label={s.name} />
              <span className="relative size-10 shrink-0 overflow-hidden rounded bg-black">
                <img src={fileUrl(image!)} alt="" className="absolute inset-0 size-full object-cover opacity-40" />
                <img src={fileUrl(s.path)} alt="" className="absolute inset-0 size-full object-cover mix-blend-screen" />
              </span>
              <span className="min-w-0 truncate">{s.name}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  )
}
