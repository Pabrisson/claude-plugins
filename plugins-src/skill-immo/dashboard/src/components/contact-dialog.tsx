import { Trash2Icon } from "lucide-react"
import { useId, useState, type ReactNode } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { api, type Listing } from "@/lib/api"
import { useSearch } from "@/lib/store"

// « Modifier le contact » or, without `index`, « Ajouter une personne »: name, role, phone and email by hand (blank
// clears), kept when the listing is refreshed; the conversation's messages to an old name take the new one. A person
// the user added can be taken off, their messages stay.
export function ContactDialog({ l, index, trigger, onSaved }: { l: Listing; index?: number; trigger: ReactNode; onSaved?: (name: string) => void }) {
  const { slug, reload } = useSearch()
  const p = index != null ? l.publishers[index] : null, id = `c${index ?? ""}${useId()}`, added = !p || p.by === "added"
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [v, setV] = useState({ name: "", role: "", phone: "", email: "" })
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value })
  async function send(contact: NonNullable<Parameters<typeof api.listing>[2]["contact"]>, done: string) {
    setBusy(true)
    try {
      await api.listing(slug, l.id, { contact })
      setOpen(false)
      await reload()
      toast.success(done)
      if ("name" in contact) onSaved?.(contact.name)
    } catch (err) { toast.error("Le contact n'a pas été enregistré", { description: `Détail technique : ${(err as Error).message}` }) }
    setBusy(false)
  }
  function save(e: React.FormEvent) {
    e.preventDefault()
    void send({ index, ...v, name: v.name.trim() }, p ? "Contact enregistré" : `${v.name.trim()} fait partie de la conversation`)
  }
  return (
    <Dialog open={open} onOpenChange={o => { setOpen(o); if (o) setV({ name: p?.name ?? "", role: p?.role ?? "", phone: p?.phone ?? "", email: p?.email ?? "" }) }}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={save} className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>{p ? "Modifier le contact" : "Ajouter une personne"}</DialogTitle>
            <DialogDescription>{p ? "Les messages de la conversation prennent le nouveau nom, et une mise à jour de l'annonce garde ce contact." : "Une autre personne de la conversation : un proche du vendeur, un notaire, un second agent. L'IA saura qui elle est avant d'écrire."}</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field><FieldLabel htmlFor={`${id}-name`}>Prénom et nom</FieldLabel><Input id={`${id}-name`} value={v.name} onChange={set("name")} autoComplete="off" maxLength={120} required={added} pattern={added ? ".*\\S.*" : undefined} placeholder={p ? "Ex. : Claire Martin, ou l'agence" : "Ex. : Paul Martin"} /></Field>
            <Field><FieldLabel htmlFor={`${id}-role`}>Rôle</FieldLabel><Input id={`${id}-role`} value={v.role} onChange={set("role")} autoComplete="off" maxLength={120} placeholder="facultatif, ex. : frère de la vendeuse, indivisaire" /></Field>
            <Field><FieldLabel htmlFor={`${id}-phone`}>Téléphone</FieldLabel><Input id={`${id}-phone`} type="tel" inputMode="tel" value={v.phone} onChange={set("phone")} autoComplete="off" placeholder="facultatif" /></Field>
            <Field><FieldLabel htmlFor={`${id}-email`}>E-mail</FieldLabel><Input id={`${id}-email`} type="email" value={v.email} onChange={set("email")} autoComplete="off" placeholder="facultatif" /></Field>
          </FieldGroup>
          <DialogFooter>
            {index != null && p?.by === "added" && <Button type="button" variant="ghost" className="text-destructive sm:mr-auto" disabled={busy} title="Ses messages restent dans la conversation" onClick={() => send({ index, delete: true }, "Contact retiré, ses messages restent")}><Trash2Icon data-icon="inline-start" />Retirer</Button>}
            <Button type="submit" disabled={busy}>{busy ? "Enregistrement…" : p ? "Enregistrer" : "Ajouter"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
