import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, BookmarkPlus, ListPlus, Loader2, MonitorUp, Search } from "lucide-react";
import { Panel } from "@/components/AdminShell";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Checkbox } from "@/components/ui/checkbox";
import { bibleApi, errMsg } from "@/lib/api";
import { draftFromPrepared, libraryNameFor, lookupDraft, manualDraft, preparedFromDraft, publishDraft, referenceOnlyDraft } from "@/lib/bible";
import { CustomSlideForm } from "@/components/bible/CustomSlideForm";
import { HymnForm } from "@/components/bible/HymnForm";
import { TranslationSelect } from "@/components/bible/TranslationSelect";
import { SlidePreview } from "@/components/bible/SlidePreview";
import { LibrarySuggest } from "@/components/bible/LibrarySuggest";

const KIND_LABEL = { manual: "manual", custom: "custom slide", reference_only: "reference only" };

export const Composer = ({ translations, defaultCode, draft, setDraft, serviceDate, serviceTime, onPrepared, onLibrary, libraryTick, songbooksTick, previewIndex, onSelectSlide }) => {
  const [refOnly, setRefOnly] = useState(false);
  const [oneSlide, setOneSlide] = useState(false);
  const [verseNums, setVerseNums] = useState(true);
  const [tab, setTab] = useState("lookup");
  const [reference, setReference] = useState("");
  const [code, setCode] = useState(null);
  const [lookupError, setLookupError] = useState("");
  const [manualLabel, setManualLabel] = useState("");
  const [manualText, setManualText] = useState("");
  const [busy, setBusy] = useState(false);
  const [dupName, setDupName] = useState(null); // the library slide this draft would duplicate, if any

  useEffect(() => { if (!code && defaultCode) setCode(defaultCode); }, [defaultCode, code]);
  useEffect(() => {
    if (["local_lookup", "reference_only"].includes(draft?.source_type)) { setReference(draft.reference_input || draft.normalized_reference); setCode(draft.translation_code); if (draft.source_type === "local_lookup") { setOneSlide(!!draft.combined); setVerseNums(draft.verse_numbers !== false); } }
  }, [draft]);

  const lookup = async (e) => {
    e?.preventDefault();
    if (!reference.trim() || !code) return;
    setBusy(true);
    setLookupError("");
    try {
      setDraft(await (refOnly ? referenceOnlyDraft(reference.trim(), code) : lookupDraft(reference.trim(), code, oneSlide, verseNums)));
    } catch (err) {
      setLookupError(errMsg(err, "Lookup failed"));
    } finally {
      setBusy(false);
    }
  };

  const toManual = () => {
    setManualLabel(reference.trim());
    setTab("manual");
  };

  const buildManual = () => {
    if (!manualLabel.trim() || !manualText.trim()) return toast.error("Enter a reference label and the text.");
    setDraft(manualDraft(manualLabel, manualText));
  };

  const savePrepared = async () => {
    try {
      await bibleApi.post("/bible/prepared", preparedFromDraft(draft, serviceDate, serviceTime));
      toast.success(`Added to prepared list for ${serviceDate} ${serviceTime}`);
      onPrepared();
    } catch (err) {
      toast.error(errMsg(err));
    }
  };

  const saveLibrary = async () => {
    const { service_date, service_time, title_or_note, ...item } = preparedFromDraft(draft, serviceDate, serviceTime);
    try {
      const name = libraryNameFor(draft);
      await bibleApi.post("/bible/library", { ...item, name });
      toast.success(`${name} saved to the slide library`);
      setDupName(name);
      onLibrary();
    } catch (err) {
      toast.error(errMsg(err));
    }
  };

  // Slides found in the library while typing: load one into the composer, or add it straight to the service.
  const useLibraryItem = async (item) => {
    try {
      setDraft(await draftFromPrepared(item, defaultCode));
      toast.success(`${item.name} loaded from the library`);
    } catch (err) {
      toast.error(`${item.name}: ${errMsg(err)}`);
    }
  };
  const addLibraryItem = async ({ id, name, created_at, exact, ...rest }) => {
    try {
      await bibleApi.post("/bible/prepared", { ...rest, title_or_note: name, service_date: serviceDate, service_time: serviceTime, library_id: id });
      toast.success(`${name} added to ${serviceDate} ${serviceTime}`);
      onPrepared();
    } catch (err) {
      toast.error(errMsg(err));
    }
  };
  const suggest = { onUse: useLibraryItem, onAdd: addLibraryItem, date: `${serviceDate} ${serviceTime}` };

  useEffect(() => {
    if (!draft) { setDupName(null); return undefined; }
    let off = false;
    const wanted = libraryNameFor(draft).toLowerCase();
    const t = setTimeout(() => {
      bibleApi.get("/bible/library/match", { params: { text: draft.normalized_reference, limit: 20 } })
        .then(({ data }) => { if (!off) setDupName(data.items.find((i) => i.name.toLowerCase() === wanted)?.name ?? null); })
        .catch(() => {});
    }, 200);
    return () => { off = true; clearTimeout(t); };
  }, [draft, libraryTick]);

  const publish = async () => {
    setBusy(true);
    try {
      await publishDraft(draft, 0);
      toast.success(`${draft.normalized_reference} is on screen`);
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="Compose" testid="composer-panel">
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-5 bg-[#0B0E14]">
          <TabsTrigger value="lookup" data-testid="composer-tab-lookup">Reference lookup</TabsTrigger>
          <TabsTrigger value="manual" data-testid="composer-tab-manual">Manual text</TabsTrigger>
          <TabsTrigger value="custom" data-testid="composer-tab-custom">Custom slide</TabsTrigger>
        </TabsList>
        <TabsContent value="lookup">
          <form onSubmit={lookup} className="flex flex-col gap-3 sm:flex-row">
            <Input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="e.g. Romans 6:23-25 or John 3:16-4:2"
              data-testid="bible-lookup-input"
              className="h-11 flex-1 bg-[#0B0E14] text-base"
            />
            <TranslationSelect translations={translations} value={code} onChange={setCode} testid="lookup-translation-select" className="sm:w-52" />
            <Button type="submit" disabled={busy || !reference.trim() || !code} data-testid="bible-lookup-btn" className="h-11">
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />} Look up
            </Button>
          </form>
          <label className="mt-3 flex w-fit cursor-pointer items-center gap-2 text-sm text-slate-300">
            <Checkbox checked={refOnly} onCheckedChange={(v) => setRefOnly(!!v)} data-testid="reference-only-checkbox" />
            Reference only (show just the reference, no verse text)
          </label>
          <label className={`mt-2 flex w-fit items-center gap-2 text-sm text-slate-300 ${refOnly ? "cursor-not-allowed opacity-40" : "cursor-pointer"}`}>
            <Checkbox checked={oneSlide && !refOnly} disabled={refOnly} onCheckedChange={(v) => setOneSlide(!!v)} data-testid="one-slide-checkbox" />
            Put the whole reference on one slide (instead of one slide per verse)
          </label>
          {oneSlide && !refOnly && (
            <label className="ml-6 mt-2 flex w-fit cursor-pointer items-center gap-2 text-sm text-slate-300">
              <Checkbox checked={verseNums} onCheckedChange={(v) => setVerseNums(!!v)} data-testid="verse-numbers-checkbox" />
              Show verse numbers (small, before each verse)
            </label>
          )}
          <LibrarySuggest text={reference} kind="scripture" translationCode={code} {...suggest} />
          {lookupError && (
            <div data-testid="lookup-error" className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-200">
              <AlertTriangle size={16} /> <span className="flex-1">{lookupError}</span>
              <Button size="sm" variant="outline" onClick={toManual} data-testid="lookup-to-manual-btn">Enter text manually</Button>
            </div>
          )}
        </TabsContent>
        <TabsContent value="manual" className="space-y-3">
          <Input value={manualLabel} onChange={(e) => setManualLabel(e.target.value)} placeholder="Reference label shown on screen" maxLength={120} data-testid="manual-label-input" className="h-11 bg-[#0B0E14]" />
          <Textarea value={manualText} onChange={(e) => setManualText(e.target.value)} rows={6} placeholder="Paste or type the text. Leave a blank line between slides." data-testid="manual-text-input" className="bg-[#0B0E14]" />
          <LibrarySuggest text={manualLabel} kind="scripture" {...suggest} />
          <Button variant="secondary" onClick={buildManual} data-testid="manual-build-btn">Build slides</Button>
        </TabsContent>
        <TabsContent value="custom" className="space-y-5">
          <HymnForm setDraft={setDraft} suggest={suggest} songbooksTick={songbooksTick} />
          <CustomSlideForm setDraft={setDraft} suggest={suggest} />
        </TabsContent>
      </Tabs>

      {draft && (
        <div className="mt-6 border-t border-[#222B3E] pt-5" data-testid="draft-preview">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <p className="font-display text-lg font-bold" data-testid="draft-reference">{draft.normalized_reference}</p>
            <span className="text-xs text-slate-500" data-testid="draft-slide-count">
              {draft.verses.length} slide{draft.verses.length === 1 ? "" : "s"} · {[KIND_LABEL[draft.source_type], draft.translation_code].filter(Boolean).join(" · ")}
            </span>
            <Button variant="outline" onClick={saveLibrary} disabled={!!dupName} title={dupName ? `Already saved as “${dupName}”` : undefined} data-testid="save-to-library-btn" className="ml-auto h-11">
              <BookmarkPlus size={16} /> {dupName ? "In library" : "Save to library"}
            </Button>
            <Button variant="outline" onClick={savePrepared} data-testid="save-to-prepared-btn" className="h-11">
              <ListPlus size={16} /> Save to prepared list
            </Button>
            <Button onClick={publish} disabled={busy} data-testid="publish-passage-btn" className="h-11 px-5 font-semibold">
              <MonitorUp size={16} /> Send to screen
            </Button>
          </div>
          {draft.warnings?.map((w) => (
            <p key={w} className="mb-2 flex items-center gap-2 text-xs text-amber-300" data-testid="draft-warning"><AlertTriangle size={12} /> {w}</p>
          ))}
          <SlidePreview draft={draft} setDraft={setDraft} activeIndex={previewIndex} onSelect={onSelectSlide} />
        </div>
      )}
    </Panel>
  );
};
