"use client";
import { useEffect, useRef, useState } from "react";
import PhotoField, { type PhotoView } from "./PhotoField";
import GalleryField, { type GalleryPhotoView } from "./GalleryField";
import { blobToBase64 } from "@/lib/image";
import {
  buildSavePayload, cardHeading, prepareItems, savedPreviews, saveBarMessage, saveErrorMessage, uploadErrorMessage, validate, type PendingPhoto,
} from "@/lib/editor-save";
import { formatEventDate, todayInEastern } from "@/lib/events";
import { movePhoto, newPhotoId, slotKey, type EditorPhoto } from "@/lib/gallery";
import { sortReps } from "@/lib/reps";
import { isUploadPath, toPublicUrl, toRepoPath, type UploadFolder } from "@/lib/uploads";
import AdminButton from "./AdminButton";
import styles from "./ListEditor.module.css";

type Item = { id: string; order: number } & Record<string, unknown>;

export type Field = {
  key: string;
  label: string;
  options?: string[]; // renders a <select> instead of a text input
  placeholder?: string;
  kind?: "headshot" | "photo" | "gallery"; // a photo picker, or a multi-photo gallery, instead of a text input
  type?: "date" | "url" | "textarea"; // input type for plain fields
  required?: boolean; // checked on save
  hint?: string; // helper text under the input
  rows?: number; // textarea height in lines (default 6)
};

type Props<T extends Item> = {
  title: string;
  path: string;
  commitMessage: string;
  itemLabel: string;
  idPrefix: string;
  fields: Field[];
  blank: Omit<T, "id" | "order">;
  initial: T[];
  base: Record<string, string>; // git blob SHA of `path` as served, for conflict checks
  uploadFolder: UploadFolder;
  byDate?: boolean; // sort by `date` and fold past items into a collapsed group
  slugs?: boolean; // give new items a permanent `slug` on save
  titleKey?: string; // field that titles each card (default: name/title)
  sortByState?: boolean; // subchapter reps: keep in state order (lib/reps.ts) instead of manual arrows
  galleries?: string[]; // gallery field keys, cleaned on save (lib/gallery.ts cleanPhotos)
};

const SAVED = "Saved. New photos appear once the site finishes updating (about a minute).";

const nameOf = (it: Item) => String(it.name || it.title || "");

// Worked out on load and after each save, never while typing, so a card
// doesn't jump into the closed group mid-edit.
function pastIdsOf(items: Item[]): string[] {
  const today = todayInEastern(new Date());
  return items.filter((it) => String(it.date ?? "") < today).map((it) => it.id);
}

function CardHeading({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <span>
      <strong>{title}</strong>
      {subtitle && <span className={styles.subtitle}> · {subtitle}</span>}
    </span>
  );
}

export default function ListEditor<T extends Item>({
  title, path, commitMessage, itemLabel, idPrefix, fields, blank, initial, base, uploadFolder, byDate, slugs, titleKey, sortByState, galleries,
}: Props<T>) {
  // Sorted on load and on save, never while typing, so cards don't jump mid-edit.
  const autoSort = (list: T[]) =>
    sortByState ? sortReps(list) : prepareItems(list, { byDate });
  const [items, setItems] = useState<T[]>(() => autoSort(initial));
  const [pastIds, setPastIds] = useState<string[]>(() => (byDate ? pastIdsOf(initial) : []));
  const [showPast, setShowPast] = useState(false);
  const [errorId, setErrorId] = useState<string | null>(null);
  // Cards start collapsed to their header; these ids are open.
  const [openIds, setOpenIds] = useState<string[]>([]);
  const openCard = (id: string) => setOpenIds((o) => (o.includes(id) ? o : [...o, id]));
  const toggleCard = (id: string) => setOpenIds((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  // Photos picked this session, keyed by slot (lib/gallery.ts slotKey).
  const [pending, setPending] = useState<Record<string, PendingPhoto>>({});
  // Photos saved this session: site URL → local preview, shown until a reload
  // because the files aren't live until the redeploy finishes.
  const [localCopies, setLocalCopies] = useState<Record<string, string>>({});
  const shown = (url: string) => localCopies[url] ?? url;
  // Published upload files to delete on the next save.
  const [deletes, setDeletes] = useState<string[]>([]);
  // Each single-photo slot's value as published, recorded the first time it changes.
  const [originals, setOriginals] = useState<Record<string, string>>({});
  const [baseShas, setBaseShas] = useState(base);
  // Galleries still decoding picked photos; their uploads haven't started yet.
  const [preparing, setPreparing] = useState(0);
  const busy = preparing > 0 || Object.values(pending).some((p) => p.status !== "uploaded");
  // Per-slot upload generation: removing or undoing bumps it, so a late
  // upload result for a photo that's no longer wanted is ignored.
  const uploadGen = useRef<Record<string, number>>({});
  const bumpGen = (slot: string) => (uploadGen.current[slot] = (uploadGen.current[slot] ?? 0) + 1);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Functional updates: uploads finish asynchronously, after other edits.
  function update(fn: (prev: T[]) => T[]) {
    setItems(fn);
    setDirty(true);
    setStatus("");
  }
  function setField(id: string, key: string, value: string) {
    update((prev) => prev.map((it) => (it.id === id ? { ...it, [key]: value } : it)));
  }
  function move(index: number, delta: number) {
    update((prev) => {
      const next = prev.slice();
      const [it] = next.splice(index, 1);
      next.splice(index + delta, 0, it);
      return next;
    });
  }
  function remove(it: T) {
    for (const f of fields) {
      if (f.kind === "gallery") photosOf(it, f.key).forEach((ph) => markForDelete(ph.src));
      else if (f.kind) markForDelete(String(originals[slotKey(it.id, f.key)] ?? it[f.key] ?? ""));
    }
    // Ignore late results for any of this item's uploads, and forget them.
    const mine = (slot: string) => slot.startsWith(`${it.id}:`);
    Object.keys(uploadGen.current).filter(mine).forEach(bumpGen);
    setPending((p) => Object.fromEntries(Object.entries(p).filter(([slot]) => !mine(slot))));
    update((prev) => prev.filter((x) => x.id !== it.id));
  }
  function add() {
    const fresh = { ...blank, id: `${idPrefix}${Date.now()}`, order: 0 } as T;
    if (byDate) Object.assign(fresh, { date: todayInEastern(new Date()) });
    update((prev) => [...prev, fresh]);
    openCard(fresh.id);
  }

  // ── Photos ──

  function rememberOriginal(it: T, key: string) {
    const slot = slotKey(it.id, key);
    setOriginals((o) => (slot in o ? o : { ...o, [slot]: String(it[key] ?? "") }));
  }
  // Only published uploads are deleted; this session's unsaved uploads simply drop.
  function markForDelete(publicUrl: string) {
    const repoPath = toRepoPath(publicUrl);
    if (isUploadPath(repoPath)) setDeletes((d) => (d.includes(repoPath) ? d : [...d, repoPath]));
  }
  function unmarkForDelete(publicUrl: string) {
    setDeletes((d) => d.filter((x) => x !== toRepoPath(publicUrl)));
  }
  function dropPending(slot: string) {
    setPending((p) => {
      const rest = { ...p };
      delete rest[slot];
      return rest;
    });
  }
  // Uploads a rendered photo into `slot`; `done` stores its public URL.
  async function upload(
    slot: string, nameHint: string, jpeg: Blob, previewUrl: string, done: (publicUrl: string) => void,
  ) {
    const gen = bumpGen(slot);
    const current = () => uploadGen.current[slot] === gen;
    setPending((p) => ({ ...p, [slot]: { status: "uploading", previewUrl, jpeg } }));
    setDirty(true);
    const fail = (error: string) => {
      if (current()) setPending((p) => ({ ...p, [slot]: { status: "failed", previewUrl, jpeg, error } }));
    };
    let res: Response;
    try {
      res = await fetch("/api/upload", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ folder: uploadFolder, nameHint, dataBase64: await blobToBase64(jpeg) }),
      });
    } catch {
      return fail(uploadErrorMessage(null));
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return fail(uploadErrorMessage(res.status, data.error));
    if (!current()) return;
    setPending((p) => ({ ...p, [slot]: { status: "uploaded", previewUrl, jpeg, upload: data } }));
    done(toPublicUrl(data.path));
  }
  function uploadPhoto(it: T, key: string, jpeg: Blob, previewUrl: string) {
    return upload(slotKey(it.id, key), nameOf(it), jpeg, previewUrl, (url) => setField(it.id, key, url));
  }
  function pickPhoto(it: T, key: string, jpeg: Blob, previewUrl: string) {
    const original = String(originals[slotKey(it.id, key)] ?? it[key] ?? "");
    rememberOriginal(it, key);
    markForDelete(original);
    void uploadPhoto(it, key, jpeg, previewUrl);
  }
  function removePhoto(it: T, f: Field) {
    const slot = slotKey(it.id, f.key);
    bumpGen(slot);
    const original = String(originals[slot] ?? it[f.key] ?? "");
    rememberOriginal(it, f.key);
    markForDelete(original);
    dropPending(slot);
    setField(it.id, f.key, ""); // no photo: pages show the default
  }
  function undoRemove(it: T, key: string) {
    const slot = slotKey(it.id, key);
    const original = originals[slot];
    if (original === undefined) return;
    bumpGen(slot);
    unmarkForDelete(original);
    dropPending(slot);
    setField(it.id, key, original);
  }

  // ── Galleries ──
  // A removed published photo stays in the list with `removed: true` until save;
  // an unsaved upload is dropped outright.

  const photosOf = (it: T, key: string) => (it[key] as EditorPhoto[] | undefined) ?? [];
  function setPhotos(id: string, key: string, fn: (photos: EditorPhoto[]) => EditorPhoto[]) {
    update((prev) => prev.map((it) => (it.id === id ? { ...it, [key]: fn(photosOf(it, key)) } : it)));
  }
  function uploadGalleryPhoto(it: T, key: string, photoId: string, jpeg: Blob, previewUrl: string) {
    return upload(slotKey(it.id, key, photoId), nameOf(it), jpeg, previewUrl, (url) =>
      setPhotos(it.id, key, (ps) => ps.map((ph) => (ph.id === photoId ? { ...ph, src: url } : ph))),
    );
  }
  function addPhotos(it: T, key: string, picked: { jpeg: Blob; previewUrl: string }[]) {
    // eslint-disable-next-line react-hooks/purity -- runs from the file picker's change handler, not during render
    const now = Date.now();
    const ids = picked.map((_, i) => newPhotoId(now, i));
    setPhotos(it.id, key, (ps) => [...ps, ...ids.map((id) => ({ id, src: "", caption: "" }))]);
    picked.forEach((p, i) => void uploadGalleryPhoto(it, key, ids[i], p.jpeg, p.previewUrl));
  }
  function removeGalleryPhoto(it: T, key: string, photo: EditorPhoto) {
    const slot = slotKey(it.id, key, photo.id);
    if (pending[slot]) {
      bumpGen(slot);
      dropPending(slot);
      setPhotos(it.id, key, (ps) => ps.filter((ph) => ph.id !== photo.id));
      return;
    }
    markForDelete(photo.src);
    setPhotos(it.id, key, (ps) => ps.map((ph) => (ph.id === photo.id ? { ...ph, removed: true } : ph)));
  }
  function undoGalleryRemove(it: T, key: string, photo: EditorPhoto) {
    unmarkForDelete(photo.src);
    setPhotos(it.id, key, (ps) => ps.map((ph) => (ph.id === photo.id ? { ...ph, removed: false } : ph)));
  }
  function renderGallery(it: T, f: Field) {
    const photos = photosOf(it, f.key);
    const find = (id: string) => photos.find((ph) => ph.id === id)!;
    const views: GalleryPhotoView[] = photos.map((ph) => {
      const p = pending[slotKey(it.id, f.key, ph.id)];
      return {
        id: ph.id, src: p?.previewUrl ?? shown(ph.src), caption: ph.caption,
        status: p?.status ?? "saved", removed: !!ph.removed, error: p?.error,
      };
    });
    return (
      <GalleryField
        key={f.key} label={f.label} photos={views}
        onPreparing={(on) => setPreparing((n) => n + (on ? 1 : -1))}
        onAdd={(picked) => addPhotos(it, f.key, picked)}
        onRemove={(id) => removeGalleryPhoto(it, f.key, find(id))}
        onUndo={(id) => undoGalleryRemove(it, f.key, find(id))}
        onRetry={(id) => {
          const p = pending[slotKey(it.id, f.key, id)];
          if (p) void uploadGalleryPhoto(it, f.key, id, p.jpeg, p.previewUrl);
        }}
        onMove={(id, delta) =>
          setPhotos(it.id, f.key, (ps) => movePhoto(ps, ps.findIndex((ph) => ph.id === id), delta))}
        onCaption={(id, value) =>
          setPhotos(it.id, f.key, (ps) => ps.map((ph) => (ph.id === id ? { ...ph, caption: value } : ph)))}
      />
    );
  }

  async function save() {
    const problem = validate(fields, items, itemLabel);
    if (problem) {
      setErrorId(problem.id);
      openCard(problem.id);
      if (pastIds.includes(problem.id)) setShowPast(true);
      setStatus(`Error: ${problem.message}`);
      requestAnimationFrame(() =>
        document.getElementById(`card-${problem.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }),
      );
      return;
    }
    setErrorId(null);
    setSaving(true);
    setStatus("Saving…");
    try {
      const ready = prepareItems(autoSort(items), { slugs, galleries });
      const payload = buildSavePayload({ path, message: commitMessage, items: ready, pending, deletes, base: baseShas });
      let res: Response;
      try {
        res = await fetch("/api/github", {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
        });
      } catch {
        setStatus(`Error: ${saveErrorMessage(null)}`);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus(`Error: ${saveErrorMessage(res.status, data.error)}`);
        return;
      }
      setBaseShas((b) => ({ ...b, ...data.blobShas }));
      // Order always follows list position, so reorders and removals never collide.
      // The fieldset is disabled while saving, so `ready` has every edit.
      setItems(ready.map((it, i) => ({ ...it, order: i + 1 })));
      if (byDate) setPastIds(pastIdsOf(ready));
      setLocalCopies((c) => ({ ...c, ...savedPreviews(pending, payload.uploads) }));
      setPending({});
      setDeletes([]);
      setOriginals({});
      setDirty(false);
      setStatus(SAVED);
    } catch (e) {
      setStatus(`Error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  }

  function renderInput(it: T, f: Field) {
    const value = String(it[f.key] ?? "");
    const id = `${it.id}-${f.key}`;
    const onChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setField(it.id, f.key, e.target.value);
    let input: React.ReactNode;
    if (f.options) {
      input = (
        <select id={id} value={value} onChange={onChange}>
          {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      );
    } else if (f.type === "textarea") {
      input = <textarea id={id} value={value} placeholder={f.placeholder} rows={f.rows ?? 6} onChange={onChange} />;
    } else {
      input = (
        <input
          id={id} value={value} placeholder={f.placeholder} onChange={onChange}
          type={f.type ?? "text"} inputMode={f.type === "url" ? "url" : undefined}
        />
      );
    }
    return (
      <label key={f.key} htmlFor={id} className={`${styles.field} ${f.type === "textarea" ? styles.wide : ""}`}>
        <span>{f.label}{f.required && <span className={styles.required} aria-hidden="true"> *</span>}</span>
        {input}
        {f.hint && <small className={styles.hint}>{f.hint}</small>}
      </label>
    );
  }

  function renderCard(it: T, i: number) {
    const open = openIds.includes(it.id);
    const heading = cardHeading(it, itemLabel, titleKey);
    // Event lists are ordered by date, so show it while collapsed.
    if (byDate && !heading.subtitle) heading.subtitle = String(it.dateLabel ?? "").trim() || formatEventDate(String(it.date ?? ""), "long") || undefined;
    return (
      <li key={it.id} id={`card-${it.id}`} className={`${styles.card} ${errorId === it.id ? styles.cardError : ""}`}>
        <div className={`${styles.cardHeader} ${open ? styles.cardHeaderOpen : ""}`}>
          <button
            type="button" className={styles.toggle} onClick={() => toggleCard(it.id)}
            aria-expanded={open} aria-controls={`fields-${it.id}`}
          >
            <span className={styles.chevron} aria-hidden="true">{open ? "▾" : "▸"}</span>
            <CardHeading {...heading} />
          </button>
          <div className={styles.actions}>
            {!byDate && !sortByState && (
              <>
                <AdminButton onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">↑</AdminButton>
                <AdminButton onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label="Move down">↓</AdminButton>
              </>
            )}
            <AdminButton onClick={() => remove(it)} className={styles.danger}>Remove</AdminButton>
          </div>
        </div>
        <div id={`fields-${it.id}`} className={styles.fields} hidden={!open}>
          {fields.map((f) => {
            if (!f.kind) return renderInput(it, f);
            if (f.kind === "gallery") return renderGallery(it, f);
            const slot = slotKey(it.id, f.key);
            const p = pending[slot];
            const original = originals[slot];
            const view: PhotoView = {
              src: p?.previewUrl ?? shown(String(it[f.key] ?? "")),
              status: p?.status ?? "saved",
              pendingDelete: !p && original !== undefined && deletes.includes(toRepoPath(original)),
              canUndo: !p && original !== undefined && String(it[f.key] ?? "") !== original,
              error: p?.error,
            };
            return (
              <PhotoField
                key={f.key} kind={f.kind} view={view}
                onPick={(jpeg, url) => pickPhoto(it, f.key, jpeg, url)}
                onRemove={() => removePhoto(it, f)}
                onUndoRemove={() => undoRemove(it, f.key)}
                onRetry={() => p && void uploadPhoto(it, f.key, p.jpeg, p.previewUrl)}
              />
            );
          })}
        </div>
      </li>
    );
  }

  const current = items.filter((it) => !pastIds.includes(it.id));
  const barMessage = saveBarMessage({ dirty, saving, busy, status });
  const past = items.filter((it) => pastIds.includes(it.id)).reverse(); // newest first

  return (
    <section className={styles.section}>
      <div className={styles.header}>
        <h2 className={styles.title}>{title}</h2>
      </div>

      {/* Disabled while saving, so nothing changes under an in-flight save. */}
      <fieldset disabled={saving} className={styles.fieldset}>
      <ol className={styles.list}>
        {current.map((it) => renderCard(it, items.indexOf(it)))}
      </ol>
      <AdminButton onClick={add}>+ Add {itemLabel}</AdminButton>
      {past.length > 0 && (
        <div className={styles.pastGroup}>
          <button
            className={styles.pastToggle} onClick={() => setShowPast((s) => !s)} aria-expanded={showPast}
          >
            {showPast ? "▾" : "▸"} Past {itemLabel}s ({past.length})
          </button>
          {showPast && <ol className={styles.list}>{past.map((it) => renderCard(it, items.indexOf(it)))}</ol>}
        </div>
      )}
      </fieldset>
      {/* The section's only Save: sticks to the bottom of the screen while this
          section is in view, and shows the save's status or result. */}
      {barMessage && (
        <div className={`${styles.saveBar} ${status.startsWith("Error") ? styles.saveBarError : ""}`}>
          <span className={styles.saveBarText} role="status"><strong>{title}</strong> · {barMessage}</span>
          <AdminButton variant="primary" size="md" onClick={save} disabled={!dirty || saving || busy}>
            {saving ? "Saving…" : "Save changes"}
          </AdminButton>
        </div>
      )}
    </section>
  );
}
