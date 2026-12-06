import { useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { bibleApi, errMsg } from "@/lib/api";
import { ServiceTimeToggle } from "@/components/ServiceTimeToggle";
import { TranslationSelect } from "@/components/bible/TranslationSelect";

const ScriptureFields = ({ form, set, translations }) => (
  <>
    <Input value={form.reference} onChange={(e) => set("reference")(e.target.value)} placeholder="Reference, e.g. Psalm 23:1-6" data-testid="prepared-reference-input" className="bg-[#0B0E14]" />
    <Input value={form.title_or_note} onChange={(e) => set("title_or_note")(e.target.value)} placeholder="Note (optional), e.g. Opening reading" maxLength={120} data-testid="prepared-note-input" className="bg-[#0B0E14]" />
    <TranslationSelect translations={translations} value={form.translation_code} onChange={set("translation_code")} testid="prepared-translation-select" />
    <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-slate-300">
      <Checkbox checked={form.reference_only} onCheckedChange={(v) => set("reference_only")(!!v)} data-testid="prepared-reference-only-checkbox" />
      Reference only (no verse text)
    </label>
    {!form.reference_only && (
      <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-slate-300">
        <Checkbox checked={form.combined} onCheckedChange={(v) => set("combined")(!!v)} data-testid="prepared-one-slide-checkbox" />
        Whole reference on one slide
      </label>
    )}
    {!form.reference_only && form.combined && (
      <label className="ml-6 flex w-fit cursor-pointer items-center gap-2 text-sm text-slate-300">
        <Checkbox checked={form.verse_numbers} onCheckedChange={(v) => set("verse_numbers")(!!v)} data-testid="prepared-verse-numbers-checkbox" />
        Show verse numbers
      </label>
    )}
    {!form.reference_only && (
      <Textarea value={form.preloaded_text_optional} onChange={(e) => set("preloaded_text_optional")(e.target.value)} rows={4} placeholder="Optional manual text (overrides lookup). Blank line = new slide." data-testid="prepared-text-input" className="bg-[#0B0E14]" />
    )}
  </>
);

const CustomFields = ({ form, set }) => (
  <>
    <Input value={form.reference} onChange={(e) => set("reference")(e.target.value)} placeholder={form.kind === "hymn" ? "Song title, e.g. Amazing Grace" : "Title, e.g. Welcome and announcements"} maxLength={200} data-testid="prepared-custom-title-input" className="bg-[#0B0E14]" />
    <Input value={form.title_or_note} onChange={(e) => set("title_or_note")(e.target.value)} placeholder="Note (optional, not shown on screen)" maxLength={120} data-testid="prepared-custom-note-input" className="bg-[#0B0E14]" />
    <Textarea value={form.preloaded_text_optional} onChange={(e) => set("preloaded_text_optional")(e.target.value)} rows={5} placeholder={form.kind === "hymn" ? "e.g. Page 112\nBaptist Hymnal" : "Optional text.\nA line with only --- starts a new slide."} data-testid="prepared-custom-body-input" className="bg-[#0B0E14]" />
  </>
);

export const PreparedDialog = ({ item, translations, defaultCode, onClose, onSaved, submit, title }) => {
  const withName = item.name !== undefined;
  const [name, setName] = useState(item.name || "");
  const [form, setForm] = useState({
    service_date: item.service_date,
    service_time: item.service_time || "AM",
    title_or_note: item.title_or_note || "",
    reference: item.reference || "",
    translation_code: item.translation_code || defaultCode,
    preloaded_text_optional: item.preloaded_text_optional || "",
    kind: item.kind || "scripture",
    reference_only: !!item.reference_only,
    combined: !!item.combined,
    verse_numbers: item.verse_numbers !== false,
    library_id: item.library_id || null,
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const custom = form.kind !== "scripture"; // hymns and custom slides are both free-text slides

  const save = async () => {
    if (withName && !name.trim()) return toast.error("Name is required.");
    if (!form.reference.trim()) return toast.error(custom ? "Title is required." : "Reference is required.");
    const body = { ...form, translation_code: custom ? null : form.translation_code,
      preloaded_text_optional: !custom && form.reference_only ? "" : form.preloaded_text_optional,
      reference_only: !custom && form.reference_only, combined: !custom && !form.reference_only && form.combined, verse_numbers: form.verse_numbers };
    setBusy(true);
    try {
      if (submit) await submit({ ...body, name: name.trim() });
      else if (item.id) await bibleApi.put(`/bible/prepared/${item.id}`, body);
      else await bibleApi.post("/bible/prepared", body);
      if (!submit) toast.success("Prepared list saved");
      onSaved();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="border-[#222B3E] bg-[#121620]" data-testid="prepared-dialog">
        <DialogHeader>
          <DialogTitle className="font-display">{title || (item.id ? "Edit prepared item" : "Add prepared item")}</DialogTitle>
        </DialogHeader>
        {withName && (
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Library name" maxLength={120} data-testid="library-name-input" className="bg-[#0B0E14]" />
        )}
        <Tabs value={form.kind} onValueChange={set("kind")}>
          <TabsList className="bg-[#0B0E14]">
            <TabsTrigger value="scripture" data-testid="prepared-kind-scripture">Scripture</TabsTrigger>
            <TabsTrigger value="hymn" data-testid="prepared-kind-hymn">Hymn</TabsTrigger>
            <TabsTrigger value="custom" data-testid="prepared-kind-custom">Custom slide</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="space-y-3">
          {item.service_date && (
            <div className="flex items-center gap-3 text-sm text-slate-300">
              <span>{item.service_date}</span>
              <ServiceTimeToggle value={form.service_time} onChange={set("service_time")} testid="prepared-dialog-time" />
            </div>
          )}
          {custom ? <CustomFields form={form} set={set} /> : <ScriptureFields form={form} set={set} translations={translations} />}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} data-testid="prepared-cancel-btn">Cancel</Button>
          <Button onClick={save} disabled={busy} data-testid="prepared-save-btn">Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
