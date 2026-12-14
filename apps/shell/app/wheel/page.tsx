"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "@/components/transition-link";
import { AuthGate } from "@/components/auth-gate";
import { LoadError } from "@/components/load-error";
import { SpinWheel, SPIN_MS } from "@/components/wheel/spin-wheel";
import {
  createWheel,
  deleteWheel,
  DuplicateWheelError,
  listWheels,
  updateWheel,
  WheelApiError,
  WHEEL_ENTRIES_MAX,
  WHEEL_ENTRY_MAX,
  WHEEL_NAME_MAX,
  type WheelTemplate,
} from "@/lib/api/wheels";
import { humanizeActionError } from "@/lib/humanize-error";

const inputCls =
  "min-w-0 rounded-md border border-white/20 bg-black/30 px-2 py-1.5 text-sm text-white placeholder-gray-500 focus:border-white/40 focus:outline-none";
const btnCls =
  "rounded-md bg-white/10 px-3 py-1.5 text-sm text-gray-100 transition-colors hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-50";
const linkBtnCls =
  "text-sm text-gray-400 underline-offset-2 transition-colors hover:text-white hover:underline disabled:cursor-not-allowed disabled:opacity-50";

// The wheel on screen survives a reload: entries plus which saved wheel it
// came from, so "Save changes" still knows its target.
const DRAFT_KEY = "shane:wheel-draft";

interface Loaded {
  id: string;
  name: string;
  /** The entries as last saved, to tell whether there is anything to save. */
  entries: string[];
}

/** Uniform in [0, 1), from the CSPRNG. */
function random01(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
}

/** Uniform integer in [0, n), rejection-sampled so no slice is favoured. */
function randomIndex(n: number): number {
  const limit = Math.floor(2 ** 32 / n) * n;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % n;
}

/**
 * The rotation that lands slice `index` of `n` under the top pointer, at
 * least five full turns past `current`. Slice i spans [i, i+1) * 360/n
 * clockwise from the top and the disc turns clockwise, so the wheel angle
 * under the pointer is 360 - rotation (mod 360). The stop point is kept off
 * the slice's edges so the result is never ambiguous to the eye.
 */
function rotationFor(current: number, index: number, n: number): number {
  const seg = 360 / n;
  const at = (index + 0.15 + 0.7 * random01()) * seg;
  const want = (((360 - at) % 360) + 360) % 360;
  const now = ((current % 360) + 360) % 360;
  return current + 5 * 360 + ((want - now + 360) % 360);
}

function sameEntries(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function readDraft(): { entries: string[]; loaded: Loaded | null } | null {
  try {
    const raw = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null") as unknown;
    if (!raw || typeof raw !== "object") return null;
    const { entries, loaded } = raw as { entries?: unknown; loaded?: unknown };
    const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");
    if (!strings(entries)) return null;
    const l = loaded as Partial<Loaded> | null | undefined;
    const validLoaded =
      l && typeof l.id === "string" && typeof l.name === "string" && strings(l.entries)
        ? { id: l.id, name: l.name, entries: l.entries }
        : null;
    return { entries: entries.slice(0, WHEEL_ENTRIES_MAX), loaded: validLoaded };
  } catch {
    return null;
  }
}

/**
 * A two-click delete rather than window.confirm: a native modal blocks the
 * page (and every browser-automation E2E run) until it is dismissed. Same
 * pattern as components/humor/clip-card.tsx.
 */
function DeleteButton({ label, disabled, onConfirm }: { label: string; disabled: boolean; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={armed ? `Confirm delete ${label}` : `Delete ${label}`}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
        }
      }}
      onBlur={() => setArmed(false)}
      className={armed ? "text-sm text-red-400 transition-colors hover:text-red-300" : linkBtnCls}
    >
      {armed ? "Confirm delete" : "Delete"}
    </button>
  );
}

function WheelContent() {
  const [entries, setEntries] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [restored, setRestored] = useState(false);

  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [winner, setWinner] = useState<number | null>(null);
  const spinTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [newEntry, setNewEntry] = useState("");
  const [editing, setEditing] = useState<{ index: number; text: string } | null>(null);

  const [templates, setTemplates] = useState<WheelTemplate[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveName, setSaveName] = useState("");
  const [duplicate, setDuplicate] = useState<{ id: string; name: string } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; text: string; error: string | null } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // localStorage is read in an effect, never during render: the server and
  // the hydration render both start from an empty wheel.
  useEffect(() => {
    const draft = readDraft();
    if (draft) {
      setEntries(draft.entries);
      setLoaded(draft.loaded);
    }
    setRestored(true);
  }, []);

  useEffect(() => {
    if (!restored) return;
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ entries, loaded }));
    } catch {
      // Storage full or disabled: the wheel still works, it just won't survive a reload.
    }
  }, [entries, loaded, restored]);

  useEffect(() => () => {
    if (spinTimer.current) clearTimeout(spinTimer.current);
  }, []);

  const load = useCallback(() => {
    setLoadError(null);
    listWheels()
      .then((list) => {
        setTemplates(list);
        // A restored draft can point at a wheel deleted in another tab; it is
        // then just an unsaved wheel. (The list is capped at 200, all of them.)
        if (list.length < 200) setLoaded((l) => (l && list.some((t) => t.id === l.id) ? l : null));
      })
      .catch(() => setLoadError("Could not load your saved wheels."));
  }, []);

  useEffect(load, [load]);

  // A restored draft's baseline is the wheel as it was saved when the draft
  // was written; it may have been edited or renamed since on another device.
  // The server copy becomes the baseline, and a draft with no unsaved changes
  // takes its entries too, so the screen never passes a stale copy off as
  // saved and Save changes never writes over an edit it did not show.
  // Local saves and deletes keep `loaded` equal to the list, so this is a
  // no-op for them.
  useEffect(() => {
    if (!templates || !loaded) return;
    const server = templates.find((t) => t.id === loaded.id);
    if (!server || (server.name === loaded.name && sameEntries(server.entries, loaded.entries))) return;
    if (sameEntries(entries, loaded.entries)) changeEntries(server.entries);
    setLoaded({ id: server.id, name: server.name, entries: server.entries });
    // Runs when the list arrives, not on every edit to the slices.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templates]);

  /** Every edit to the slices invalidates the last result's index. */
  function changeEntries(next: string[]) {
    setEntries(next);
    setWinner(null);
  }

  function spin() {
    if (spinning || entries.length < 2) return;
    const index = randomIndex(entries.length);
    const target = rotationFor(rotation, index, entries.length);
    setWinner(null);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setRotation(target);
      setWinner(index);
      return;
    }
    setSpinning(true);
    setRotation(target);
    // A timer rather than transitionend: a transition in a background tab may
    // never run, and the result must still arrive.
    spinTimer.current = setTimeout(() => {
      setSpinning(false);
      setWinner(index);
    }, SPIN_MS);
  }

  function addEntry(e: React.FormEvent) {
    e.preventDefault();
    const value = newEntry.trim();
    if (!value) return;
    if (entries.length >= WHEEL_ENTRIES_MAX) {
      setError(`A wheel holds at most ${WHEEL_ENTRIES_MAX} entries.`);
      return;
    }
    setError(null);
    changeEntries([...entries, value]);
    setNewEntry("");
  }

  function saveEdit() {
    if (!editing) return;
    const value = editing.text.trim();
    // Clearing the text is not a delete; Remove is right beside it.
    if (value) changeEntries(entries.map((v, i) => (i === editing.index ? value : v)));
    setEditing(null);
  }

  function removeEntry(index: number) {
    // The editor follows its entry by index: removing a row above it shifts
    // that entry up one, and without the shift Save would overwrite the next.
    if (editing?.index === index) setEditing(null);
    else if (editing && editing.index > index) setEditing({ ...editing, index: editing.index - 1 });
    changeEntries(entries.filter((_, i) => i !== index));
  }

  function upsertTemplate(t: WheelTemplate) {
    setTemplates((list) => [t, ...(list ?? []).filter((x) => x.id !== t.id)]);
    setLoaded({ id: t.id, name: t.name, entries: t.entries });
  }

  async function run(action: () => Promise<void>, fallback: string) {
    setError(null);
    setStatus(null);
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(humanizeActionError(e, fallback));
    } finally {
      setBusy(false);
    }
  }

  function saveAsNew(e: React.FormEvent) {
    e.preventDefault();
    const name = saveName.trim();
    if (!name || entries.length === 0) return;
    setDuplicate(null);
    void run(async () => {
      try {
        const created = await createWheel({ name, entries });
        upsertTemplate(created);
        setSaveName("");
        setStatus(`Saved as “${created.name}”.`);
      } catch (err) {
        if (err instanceof DuplicateWheelError) {
          setDuplicate({ id: err.id, name });
          return;
        }
        throw err;
      }
    }, "Failed to save the wheel");
  }

  function overwrite(target: { id: string; name: string }) {
    void run(async () => {
      const updated = await updateWheel(target.id, { entries });
      upsertTemplate(updated);
      setDuplicate(null);
      setSaveName("");
      setStatus(`Saved over “${updated.name}”.`);
    }, "Failed to save the wheel");
  }

  function saveChanges() {
    if (!loaded || entries.length === 0) return;
    void run(async () => {
      const updated = await updateWheel(loaded.id, { entries });
      upsertTemplate(updated);
      setStatus(`Saved “${updated.name}”.`);
    }, "Failed to save changes");
  }

  function loadTemplate(t: WheelTemplate) {
    setEditing(null);
    setDuplicate(null);
    setError(null);
    changeEntries(t.entries);
    setLoaded({ id: t.id, name: t.name, entries: t.entries });
    setStatus(`Loaded “${t.name}”.`);
  }

  function removeTemplate(t: WheelTemplate) {
    void run(async () => {
      await deleteWheel(t.id);
      setTemplates((list) => (list ?? []).filter((x) => x.id !== t.id));
      // The slices stay on screen; they are just no longer tied to a saved wheel.
      if (loaded?.id === t.id) setLoaded(null);
      if (duplicate?.id === t.id) setDuplicate(null);
      if (renaming?.id === t.id) setRenaming(null);
      setStatus(`Deleted “${t.name}”.`);
    }, "Failed to delete the wheel");
  }

  function renameTemplate(t: WheelTemplate) {
    if (!renaming || renaming.id !== t.id) return;
    const name = renaming.text.trim();
    // Blank or unchanged is a cancel, not a request. A change of case only is a
    // real rename: the server compares the row with itself, so it is no clash.
    if (!name || name === t.name) {
      setRenaming(null);
      return;
    }
    void run(async () => {
      try {
        const updated = await updateWheel(t.id, { name });
        // A rename moves updatedAt, so the server lists it first too.
        setTemplates((list) => [updated, ...(list ?? []).filter((x) => x.id !== t.id)]);
        // Only the label follows: the entries and the last result stay put.
        setLoaded((l) => (l && l.id === t.id ? { ...l, name: updated.name } : l));
        // The Replace prompt named this wheel by its old name.
        setDuplicate((d) => (d?.id === t.id ? null : d));
        setRenaming(null);
        setStatus(`Renamed “${t.name}” to “${updated.name}”.`);
      } catch (err) {
        if (err instanceof DuplicateWheelError) {
          setRenaming((r) => (r && r.id === t.id ? { ...r, error: `You already have a wheel called “${name}”.` } : r));
          return;
        }
        if (err instanceof WheelApiError && err.status === 404) {
          // Deleted in another tab: the same outcome as deleting it here.
          setTemplates((list) => (list ?? []).filter((x) => x.id !== t.id));
          setLoaded((l) => (l?.id === t.id ? null : l));
          setDuplicate((d) => (d?.id === t.id ? null : d));
          setRenaming(null);
          setStatus(`“${t.name}” was already deleted.`);
          return;
        }
        throw err;
      }
    }, "Failed to rename the wheel");
  }

  function newWheel() {
    setEditing(null);
    setDuplicate(null);
    setStatus(null);
    changeEntries([]);
    setLoaded(null);
  }

  const dirty = loaded !== null && !sameEntries(entries, loaded.entries);
  const result = winner !== null ? entries[winner] : null;

  return (
    <div className="mx-auto max-w-5xl px-4 py-12">
      <header className="mb-8 flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Spin Wheel</h1>
          <p className="mt-2 text-sm text-gray-400">
            Put the options on the wheel, spin it, and let it decide. Save a wheel to spin it again next week.
          </p>
        </div>
        <Link href="/" className="text-sm text-gray-400 hover:text-gray-300">
          ← Home
        </Link>
      </header>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <section aria-label="Wheel" className="flex flex-col items-center gap-5">
          <SpinWheel entries={entries} rotation={rotation} spinning={spinning} winner={winner} />
          <button
            type="button"
            onClick={spin}
            disabled={spinning || entries.length < 2}
            className="rounded-full bg-white px-8 py-2.5 text-base font-semibold text-black transition-colors hover:bg-gray-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {spinning ? "Spinning…" : "Spin"}
          </button>
          <div aria-live="polite" className="min-h-14 text-center">
            {result !== null ? (
              <>
                <p className="text-xs uppercase tracking-wider text-gray-400">The wheel says</p>
                <p className="mt-1 break-words text-2xl font-semibold text-white">{result}</p>
              </>
            ) : entries.length < 2 && !spinning ? (
              <p className="text-sm text-gray-400">Add at least two entries to spin.</p>
            ) : null}
          </div>
        </section>

        <section aria-labelledby="wheel-entries-heading">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 id="wheel-entries-heading" className="text-lg font-semibold">
              Entries <span className="text-sm font-normal text-gray-400">({entries.length})</span>
            </h2>
            {(entries.length > 0 || loaded) && (
              <button type="button" onClick={newWheel} disabled={spinning || busy} className={linkBtnCls}>
                New wheel
              </button>
            )}
          </div>

          <form onSubmit={addEntry} className="flex gap-2">
            <input
              value={newEntry}
              onChange={(e) => setNewEntry(e.target.value)}
              maxLength={WHEEL_ENTRY_MAX}
              placeholder="Add an option, e.g. Mapo tofu"
              aria-label="New entry"
              disabled={spinning}
              className={`${inputCls} flex-1`}
            />
            <button type="submit" disabled={spinning || !newEntry.trim()} className={btnCls}>
              Add
            </button>
          </form>

          {entries.length === 0 ? (
            <p className="mt-4 text-sm text-gray-400">No entries yet. Add some, or load a saved wheel below.</p>
          ) : (
            <ol className="mt-4 divide-y divide-white/[0.06] rounded-lg border border-white/[0.08]">
              {entries.map((entry, i) => (
                <li key={i} className="flex items-center gap-2 px-3 py-2">
                  {editing?.index === i ? (
                    <form
                      className="flex flex-1 items-center gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        saveEdit();
                      }}
                    >
                      <input
                        autoFocus
                        value={editing.text}
                        onChange={(e) => setEditing({ index: i, text: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setEditing(null);
                        }}
                        maxLength={WHEEL_ENTRY_MAX}
                        aria-label={`Edit entry ${i + 1}`}
                        className={`${inputCls} flex-1`}
                      />
                      <button type="submit" className={linkBtnCls}>
                        Save
                      </button>
                      <button type="button" onClick={() => setEditing(null)} className={linkBtnCls}>
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <>
                      <span
                        className={`flex-1 break-words text-sm ${winner === i ? "font-semibold text-white" : "text-gray-200"}`}
                      >
                        {entry}
                      </span>
                      <button
                        type="button"
                        onClick={() => setEditing({ index: i, text: entry })}
                        disabled={spinning}
                        aria-label={`Edit ${entry}`}
                        className={linkBtnCls}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => removeEntry(i)}
                        disabled={spinning}
                        aria-label={`Remove ${entry}`}
                        className={linkBtnCls}
                      >
                        Remove
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <section aria-labelledby="wheel-saved-heading" className="mt-12 border-t border-white/[0.08] pt-8">
        <h2 id="wheel-saved-heading" className="text-lg font-semibold">
          Saved wheels
        </h2>

        {loaded && (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
            <span className="text-gray-300">
              On the wheel: <span className="font-medium text-white">{loaded.name}</span>
              {dirty && <span className="text-gray-400"> (unsaved changes)</span>}
            </span>
            {dirty && (
              <button
                type="button"
                onClick={saveChanges}
                disabled={busy || spinning || entries.length === 0}
                className={btnCls}
              >
                Save changes
              </button>
            )}
          </div>
        )}

        <form onSubmit={saveAsNew} className="mt-4 flex max-w-lg gap-2">
          <input
            value={saveName}
            onChange={(e) => {
              setSaveName(e.target.value);
              setDuplicate(null);
            }}
            maxLength={WHEEL_NAME_MAX}
            placeholder="Name, e.g. Weekly dinner"
            aria-label="Wheel name"
            className={`${inputCls} flex-1`}
          />
          <button type="submit" disabled={busy || !saveName.trim() || entries.length === 0} className={btnCls}>
            Save as new
          </button>
        </form>

        <div aria-live="polite" className="mt-2 min-h-5 text-sm">
          {duplicate && (
            <p className="text-gray-300">
              You already have a wheel called “{duplicate.name}”.{" "}
              <button
                type="button"
                onClick={() => overwrite(duplicate)}
                disabled={busy}
                className="text-white underline decoration-white/30 underline-offset-2 transition-colors hover:decoration-white"
              >
                Replace its entries with these
              </button>
            </p>
          )}
          {status && !duplicate && <p className="text-gray-400">{status}</p>}
          {error && <p className="text-red-400">{error}</p>}
        </div>

        <div className="mt-4">
          {loadError ? (
            <LoadError message={loadError} onRetry={load} stale={templates !== null} />
          ) : templates === null ? (
            <p className="text-sm text-gray-400">Loading saved wheels…</p>
          ) : templates.length === 0 ? (
            <p className="text-sm text-gray-400">No saved wheels yet.</p>
          ) : null}
          {templates && templates.length > 0 && (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {templates.map((t) => (
                <li
                  key={t.id}
                  className={`rounded-lg border px-4 py-3 ${
                    loaded?.id === t.id ? "border-white/30 bg-white/[0.05]" : "border-white/[0.08] bg-white/[0.025]"
                  }`}
                >
                  {renaming?.id === t.id ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        renameTemplate(t);
                      }}
                    >
                      <input
                        autoFocus
                        value={renaming.text}
                        onChange={(e) => setRenaming({ id: t.id, text: e.target.value, error: null })}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setRenaming(null);
                        }}
                        maxLength={WHEEL_NAME_MAX}
                        aria-label={`New name for ${t.name}`}
                        aria-invalid={renaming.error !== null}
                        aria-describedby={renaming.error ? `wheel-rename-error-${t.id}` : undefined}
                        className={`${inputCls} w-full`}
                      />
                      {renaming.error && (
                        <p id={`wheel-rename-error-${t.id}`} className="mt-1 text-xs text-red-400">
                          {renaming.error}
                        </p>
                      )}
                      <div className="mt-3 flex items-center gap-4">
                        <button type="submit" disabled={busy} className={linkBtnCls}>
                          Save name
                        </button>
                        <button type="button" onClick={() => setRenaming(null)} className={linkBtnCls}>
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <p className="break-words font-medium text-white">{t.name}</p>
                  )}
                  <p className="mt-0.5 text-xs text-gray-400">
                    {t.entries.length} {t.entries.length === 1 ? "entry" : "entries"}
                  </p>
                  <div className={`mt-3 flex items-center gap-4 ${renaming?.id === t.id ? "hidden" : ""}`}>
                    {/* Not while a write is pending, like New wheel: its response
                        re-ties the screen to the wheel it wrote, so a wheel loaded
                        meanwhile would show under that wheel's name and Save
                        changes would overwrite it. */}
                    <button
                      type="button"
                      onClick={() => loadTemplate(t)}
                      disabled={spinning || busy}
                      aria-label={`Load ${t.name}`}
                      className={linkBtnCls}
                    >
                      Load
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenaming({ id: t.id, text: t.name, error: null })}
                      disabled={busy}
                      aria-label={`Rename ${t.name}`}
                      className={linkBtnCls}
                    >
                      Rename
                    </button>
                    <DeleteButton label={t.name} disabled={busy} onConfirm={() => removeTemplate(t)} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}

export default function WheelPage() {
  return (
    <AuthGate>
      <WheelContent />
    </AuthGate>
  );
}
