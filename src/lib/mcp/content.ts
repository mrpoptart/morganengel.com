import "server-only";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { Timestamp, FieldValue } from "firebase-admin/firestore";
import { adminBucket, adminDb } from "@/lib/firebase-admin";
import { ensureSlug } from "@/lib/slug";
import { generateExcerpt } from "@/lib/excerpt";
import { prepareContent } from "./sanitize";

// Server-side versions of the admin panel's writes, used by the MCP tools.
// They mirror src/lib/{posts,journal,trips,quotes}.ts, which write from the
// browser, and refresh the cached public pages after each change.

export type Kind = "post" | "journal" | "trip" | "quote";

export const COLLECTION: Record<Kind, string> = {
  post: "posts",
  journal: "journal",
  trip: "trips",
  quote: "quotes",
};

const URL_PREFIX: Partial<Record<Kind, string>> = {
  post: "/posts/",
  journal: "/journal/",
  trip: "/trips/",
};

type Data = FirebaseFirestore.DocumentData;

function iso(ts: unknown): string | null {
  return ts instanceof Timestamp ? ts.toDate().toISOString() : null;
}

function parseDate(value: string | undefined, field: string): Timestamp | undefined {
  if (value === undefined) return undefined;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new Error(`${field} is not a valid date: ${value}`);
  return Timestamp.fromDate(d);
}

/** Mark the whole public site stale, as /api/revalidate does for the editor. */
export function refreshPublicSite() {
  revalidatePath("/", "layout");
}

function serialize(kind: Kind, id: string, d: Data, full: boolean) {
  const out: Record<string, unknown> = {
    kind,
    id,
    publishedAt: iso(d.publishedAt),
    updatedAt: iso(d.updatedAt),
  };
  if (kind === "quote") {
    out.body = d.body;
    out.author = d.author;
    return out;
  }
  out.title = d.title;
  out.slug = d.slug;
  out.status = d.status;
  if (d.slug && URL_PREFIX[kind]) out.url = URL_PREFIX[kind] + d.slug;
  if (d.coverImage) out.coverImage = d.coverImage;
  if (d.author) out.author = d.author;
  if (kind !== "trip") out.tags = d.tags ?? [];
  if (kind === "journal") {
    out.tripId = d.tripId ?? null;
    out.location = d.location ?? null;
    out.galleryCount = (d.gallery ?? []).length;
  }
  if (full) {
    out.createdAt = iso(d.createdAt);
    if (kind === "trip") out.description = d.description;
    else out.content = d.content;
    if (kind === "journal") out.gallery = d.gallery ?? [];
  } else if (kind !== "trip") {
    out.excerpt = d.excerpt;
  }
  return out;
}

export async function listItems(
  kind: Kind,
  opts: { status?: "draft" | "published"; tag?: string; search?: string; tripId?: string; limit?: number }
) {
  const snap = await adminDb.collection(COLLECTION[kind]).get();
  const q = opts.search?.toLowerCase();
  const rows = snap.docs
    .filter((doc) => {
      const d = doc.data();
      if (opts.status && kind !== "quote" && d.status !== opts.status) return false;
      if (opts.tag && !(d.tags ?? []).includes(opts.tag)) return false;
      if (opts.tripId && d.tripId !== opts.tripId) return false;
      if (q) {
        const hay = [d.title, d.slug, d.body, d.author, d.excerpt, d.description, ...(d.tags ?? [])]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    // Same order as the admin dashboard: drafts first, then newest first.
    .sort((a, b) => {
      const key = (d: Data) =>
        d.status === "draft" ? Number.POSITIVE_INFINITY : (d.publishedAt?.toMillis?.() ?? 0);
      return key(b.data()) - key(a.data());
    });
  const limit = opts.limit ?? 50;
  return {
    total: rows.length,
    items: rows.slice(0, limit).map((doc) => serialize(kind, doc.id, doc.data(), false)),
  };
}

async function findDoc(kind: Kind, idOrSlug: string) {
  const col = adminDb.collection(COLLECTION[kind]);
  const byId = await col.doc(idOrSlug).get();
  if (byId.exists) return byId;
  if (kind !== "quote") {
    const bySlug = await col.where("slug", "==", idOrSlug).limit(1).get();
    if (!bySlug.empty) return bySlug.docs[0];
  }
  throw new Error(`No ${kind} found with id or slug "${idOrSlug}"`);
}

export async function getItem(kind: Kind, idOrSlug: string) {
  const doc = await findDoc(kind, idOrSlug);
  return serialize(kind, doc.id, doc.data()!, true);
}

export interface ItemFields {
  title?: string;
  slug?: string;
  content?: string;
  description?: string;
  body?: string;
  author?: string;
  tags?: string[];
  coverImage?: string | null;
  publishedAt?: string;
  tripId?: string | null;
  location?: { lat: number; lng: number; label?: string } | null;
  gallery?: string[];
}

async function checkSlugFree(kind: Kind, slug: string, selfId?: string) {
  const clash = await adminDb.collection(COLLECTION[kind]).where("slug", "==", slug).get();
  if (clash.docs.some((d) => d.id !== selfId)) {
    throw new Error(`Another ${kind} already uses the slug "${slug}". Pick a different one.`);
  }
}

async function checkTrip(tripId: string | null | undefined) {
  if (!tripId) return;
  const trip = await adminDb.collection("trips").doc(tripId).get();
  if (!trip.exists) throw new Error(`No trip with id "${tripId}"`);
}

function cleanTags(tags: string[]): string[] {
  return [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
}

function cleanLocation(loc: ItemFields["location"]) {
  if (!loc) return null;
  const out: { lat: number; lng: number; label?: string } = { lat: loc.lat, lng: loc.lng };
  if (loc.label) out.label = loc.label;
  return out;
}

/** Turn tool input into the Firestore fields for this kind (no status changes). */
async function buildFields(kind: Kind, f: ItemFields, selfId?: string, existingTitle?: string) {
  const u: Record<string, unknown> = {};
  if (kind === "quote") {
    if (f.body !== undefined) u.body = f.body;
    if (f.author !== undefined) u.author = f.author;
  } else {
    if (f.title !== undefined) u.title = f.title;
    if (f.slug !== undefined || selfId === undefined) {
      const slug = ensureSlug(f.slug, f.title ?? existingTitle ?? "");
      await checkSlugFree(kind, slug, selfId);
      u.slug = slug;
    }
    if (f.author !== undefined) u.author = f.author;
    if (f.coverImage !== undefined) u.coverImage = f.coverImage ?? FieldValue.delete();
    if (kind === "trip") {
      if (f.description !== undefined) u.description = f.description;
    } else {
      if (f.content !== undefined) {
        u.content = prepareContent(f.content);
        u.excerpt = generateExcerpt(u.content as string);
      }
      if (f.tags !== undefined) u.tags = cleanTags(f.tags);
    }
    if (kind === "journal") {
      if (f.tripId !== undefined) {
        await checkTrip(f.tripId);
        u.tripId = f.tripId ?? null;
      }
      if (f.location !== undefined) u.location = cleanLocation(f.location);
      if (f.gallery !== undefined) u.gallery = f.gallery;
    }
  }
  const publishedAt = parseDate(f.publishedAt, "publishedAt");
  if (publishedAt) u.publishedAt = publishedAt;
  return u;
}

/** Creates a draft (quotes have no drafts, so a new quote is live at once). */
export async function createItem(kind: Kind, f: ItemFields) {
  const now = Timestamp.now();
  const fields = await buildFields(kind, f);
  if (fields.coverImage instanceof FieldValue) delete fields.coverImage;
  const payload: Record<string, unknown> = { createdAt: now, updatedAt: now, ...fields };
  if (kind === "quote") {
    payload.publishedAt = fields.publishedAt ?? now;
  } else {
    payload.status = "draft";
    // A draft keeps a chosen date so publishing later uses it.
    payload.publishedAt = fields.publishedAt ?? null;
    if (kind === "trip") payload.description ??= "";
    else {
      payload.content ??= "";
      payload.excerpt ??= "";
      payload.tags ??= [];
    }
    if (kind === "journal") {
      payload.location ??= null;
      payload.gallery ??= [];
      payload.tripId ??= null;
    }
  }
  const ref = await adminDb.collection(COLLECTION[kind]).add(payload);
  refreshPublicSite();
  return getItem(kind, ref.id);
}

export async function updateItem(kind: Kind, id: string, f: ItemFields) {
  const doc = await findDoc(kind, id);
  const fields = await buildFields(kind, f, doc.id, doc.data()!.title);
  await doc.ref.update({ ...fields, updatedAt: Timestamp.now() });
  refreshPublicSite();
  return getItem(kind, doc.id);
}

export async function setStatus(
  kind: Exclude<Kind, "quote">,
  id: string,
  status: "draft" | "published",
  publishedAt?: string
) {
  const doc = await findDoc(kind, id);
  const u: Record<string, unknown> = { status, updatedAt: Timestamp.now() };
  const date = parseDate(publishedAt, "publishedAt");
  if (date) u.publishedAt = date;
  else if (status === "published" && !doc.data()!.publishedAt) u.publishedAt = Timestamp.now();
  await doc.ref.update(u);
  refreshPublicSite();
  return getItem(kind, doc.id);
}

export async function deleteItem(kind: Kind, id: string) {
  const doc = await findDoc(kind, id);
  const summary = serialize(kind, doc.id, doc.data()!, false);
  await doc.ref.delete();
  refreshPublicSite();
  return summary;
}

/** Tags used by posts and journal entries, with how many items carry each. */
export async function listTags() {
  const counts = new Map<string, { posts: number; journal: number }>();
  for (const kind of ["post", "journal"] as const) {
    const snap = await adminDb.collection(COLLECTION[kind]).get();
    for (const doc of snap.docs) {
      for (const tag of doc.data().tags ?? []) {
        const c = counts.get(tag) ?? { posts: 0, journal: 0 };
        if (kind === "post") c.posts++;
        else c.journal++;
        counts.set(tag, c);
      }
    }
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([tag, c]) => ({ tag, ...c }));
}

/** Rename a tag everywhere; renaming onto an existing tag merges the two. */
export async function renameTag(from: string, to: string) {
  const target = to.trim();
  if (!target) throw new Error("The new tag name is empty");
  let changed = 0;
  const batch = adminDb.batch();
  for (const kind of ["post", "journal"] as const) {
    const snap = await adminDb.collection(COLLECTION[kind]).where("tags", "array-contains", from).get();
    for (const doc of snap.docs) {
      const tags: string[] = doc.data().tags ?? [];
      batch.update(doc.ref, {
        tags: cleanTags(tags.map((t) => (t === from ? target : t))),
        updatedAt: Timestamp.now(),
      });
      changed++;
    }
  }
  if (changed > 0) {
    await batch.commit();
    refreshPublicSite();
  }
  return { from, to: target, itemsChanged: changed };
}

const IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/svg+xml": "svg",
};
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

/** Store an image in the same Storage folder the editor uses; returns its public URL. */
export async function storeImage(bytes: Buffer, contentType: string): Promise<string> {
  const ext = IMAGE_TYPES[contentType];
  if (!ext) throw new Error(`Unsupported image type "${contentType}"`);
  // SVG can carry scripts; the editor never makes one, so refuse it here too.
  if (ext === "svg") throw new Error("SVG images aren't accepted; use PNG, JPEG, GIF, WebP or AVIF");
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error("Image is larger than 15 MB");
  const path = `images/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  const token = randomUUID();
  await adminBucket.file(path).save(bytes, {
    contentType,
    metadata: { metadata: { firebaseStorageDownloadTokens: token } },
  });
  // Same URL shape as getDownloadURL() in the browser SDK.
  return (
    `https://firebasestorage.googleapis.com/v0/b/${adminBucket.name}/o/` +
    `${encodeURIComponent(path)}?alt=media&token=${token}`
  );
}

/** Fetch an image from a public https URL, for upload_image's url option. */
export async function fetchImage(url: string): Promise<{ bytes: Buffer; contentType: string }> {
  const u = new URL(url);
  if (u.protocol !== "https:") throw new Error("Image URL must start with https://");
  const res = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Downloading the image failed: HTTP ${res.status}`);
  const contentType = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!IMAGE_TYPES[contentType]) throw new Error(`That URL is not an image (content-type "${contentType}")`);
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_IMAGE_BYTES) throw new Error("Image is larger than 15 MB");
  const bytes = Buffer.from(await res.arrayBuffer());
  return { bytes, contentType };
}
