import "server-only";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  createItem,
  deleteItem,
  fetchImage,
  getItem,
  listItems,
  listTags,
  renameTag,
  setStatus,
  storeImage,
  updateItem,
  MAX_IMAGE_BYTES,
  type ItemFields,
  type Kind,
} from "./content";

const INSTRUCTIONS = `Manage the content of morganengel.com ("Morgan's Unquiet Mind"): blog posts, travel journal entries, trips and quotes.

Content kinds:
- post: a blog post at /posts/<slug>. HTML content, tags, optional cover image.
- journal: a travel journal entry at /journal/<slug>. Like a post, plus an optional trip (trip_id), map location and photo gallery.
- trip: groups journal entries; has a plain-text description, shown at /trips/<slug>.
- quote: a short quote with an author. Quotes have no drafts: creating one puts it on the site at once.

New posts, journal entries and trips are created as drafts. Use publish_item to put one on the site and unpublish_item to take it back to a draft. Changes go live on the public site straight away.

Content is HTML, in the same shape the site's editor writes:
- paragraphs <p>, headings <h2>/<h3>, <strong>, <em>, <u>, <mark>, <a href>, lists <ul>/<ol>, <hr>
- images: <img src="URL" alt="...">. To add a new picture, call upload_image first and use the URL it returns.
- an image caption or small aside: <p class="caption">...</p>
- a quote: <blockquote><p>quote text</p><footer class="attribution">Name</footer></blockquote> (the dash before the name is added by the site)
- code: <pre><code class="language-js">...</code></pre>
- YouTube: <div data-youtube-video><iframe src="https://www.youtube.com/embed/VIDEO_ID"></iframe></div>
Scripts, event handlers and non-YouTube iframes are removed.

Before changing an item, read it with get_item so you keep what you aren't changing. update_* tools replace only the fields you pass; content, tags and gallery are replaced as a whole.`;

const kindSchema = z.enum(["post", "journal", "trip", "quote"]);
const publishableKind = z.enum(["post", "journal", "trip"]);

const dateField = z
  .string()
  .describe("Publish date as an ISO 8601 date or date-time, e.g. 2026-12-24 or 2026-12-24T18:30:00Z. Sets the order items appear in.");

const common = {
  title: z.string().min(1).describe("Title"),
  slug: z
    .string()
    .describe("URL slug (lowercase-with-dashes). Changing it changes the item's URL. Defaults to one made from the title."),
  content: z.string().describe("Body as HTML (see the server instructions for the supported elements)"),
  tags: z.array(z.string()).describe("Tags, replacing the current list"),
  cover_image: z.string().url().nullable().describe("Cover image URL (from upload_image), or null to remove it"),
  author: z.string().describe("Author name shown on the item"),
  published_at: dateField,
};

const location = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    label: z.string().optional().describe('Place name, e.g. "Kyoto, Japan"'),
  })
  .nullable()
  .describe("Where the entry was written, shown on the map; null to remove");

const journalExtra = {
  trip_id: z.string().nullable().describe("Id of the trip this entry belongs to (see list_items kind=trip), or null"),
  location,
  gallery: z.array(z.string().url()).describe("Photo gallery image URLs in order, replacing the current gallery"),
};

type Args = Record<string, unknown>;

function toFields(a: Args): ItemFields {
  const f: ItemFields = {};
  if (a.title !== undefined) f.title = a.title as string;
  if (a.slug !== undefined) f.slug = a.slug as string;
  if (a.content !== undefined) f.content = a.content as string;
  if (a.description !== undefined) f.description = a.description as string;
  if (a.body !== undefined) f.body = a.body as string;
  if (a.author !== undefined) f.author = a.author as string;
  if (a.tags !== undefined) f.tags = a.tags as string[];
  if (a.cover_image !== undefined) f.coverImage = a.cover_image as string | null;
  if (a.published_at !== undefined) f.publishedAt = a.published_at as string;
  if (a.trip_id !== undefined) f.tripId = a.trip_id as string | null;
  if (a.location !== undefined) f.location = a.location as ItemFields["location"];
  if (a.gallery !== undefined) f.gallery = a.gallery as string[];
  return f;
}

function json(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

/** Run a tool body, turning thrown errors into a tool error Claude can read. */
async function run(fn: () => Promise<unknown>) {
  try {
    return json(await fn());
  } catch (err) {
    return {
      isError: true,
      content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }],
    };
  }
}

const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

export function createMcpServer(): McpServer {
  const server = new McpServer(
    { name: "morganengel.com", version: "1.0.0" },
    { instructions: INSTRUCTIONS }
  );

  // ---- Reading ----

  server.registerTool(
    "list_items",
    {
      title: "List content",
      description:
        "List posts, journal entries, trips or quotes, drafts first then newest first. Returns summaries (no full content); use get_item for the full item.",
      inputSchema: {
        kind: kindSchema,
        status: z.enum(["draft", "published"]).optional().describe("Only drafts or only published (not for quotes)"),
        tag: z.string().optional().describe("Only items with this tag"),
        search: z.string().optional().describe("Case-insensitive text to look for in title, slug, excerpt, tags or quote text"),
        trip_id: z.string().optional().describe("Journal entries of this trip only"),
        limit: z.number().int().min(1).max(500).optional().describe("Most items to return (default 50)"),
      },
      annotations: READ,
    },
    (a) =>
      run(() =>
        listItems(a.kind, { status: a.status, tag: a.tag, search: a.search, tripId: a.trip_id, limit: a.limit })
      )
  );

  server.registerTool(
    "get_item",
    {
      title: "Get one item",
      description: "Get a post, journal entry, trip or quote in full, by its id or slug.",
      inputSchema: { kind: kindSchema, id_or_slug: z.string().min(1) },
      annotations: READ,
    },
    (a) => run(() => getItem(a.kind, a.id_or_slug))
  );

  server.registerTool(
    "list_tags",
    {
      title: "List tags",
      description: "Every tag used by posts and journal entries, with how many of each carry it.",
      inputSchema: {},
      annotations: READ,
    },
    () => run(() => listTags())
  );

  // ---- Creating and editing (never publishes, except quotes) ----

  server.registerTool(
    "create_post",
    {
      title: "Create a draft post",
      description: "Create a blog post as a draft. It isn't on the public site until publish_item is called.",
      inputSchema: {
        title: common.title,
        content: common.content.optional(),
        tags: common.tags.optional(),
        slug: common.slug.optional(),
        cover_image: common.cover_image.optional(),
        author: common.author.optional(),
        published_at: common.published_at.optional(),
      },
      annotations: WRITE,
    },
    (a) => run(() => createItem("post", toFields(a)))
  );

  server.registerTool(
    "update_post",
    {
      title: "Edit a post",
      description:
        "Change a post's title, content, tags, slug, cover image, author or date. Only the fields you pass change. Doesn't change whether it's published; if it is published, the change is live at once.",
      inputSchema: {
        id: z.string().describe("Post id or slug"),
        title: common.title.optional(),
        content: common.content.optional(),
        tags: common.tags.optional(),
        slug: common.slug.optional(),
        cover_image: common.cover_image.optional(),
        author: common.author.optional(),
        published_at: common.published_at.optional(),
      },
      annotations: WRITE,
    },
    (a) => run(() => updateItem("post", a.id, toFields(a)))
  );

  server.registerTool(
    "create_journal_entry",
    {
      title: "Create a draft journal entry",
      description: "Create a travel journal entry as a draft, optionally in a trip, with a map location and photo gallery.",
      inputSchema: {
        title: common.title,
        content: common.content.optional(),
        tags: common.tags.optional(),
        slug: common.slug.optional(),
        cover_image: common.cover_image.optional(),
        author: common.author.optional(),
        published_at: common.published_at.optional(),
        trip_id: journalExtra.trip_id.optional(),
        location: journalExtra.location.optional(),
        gallery: journalExtra.gallery.optional(),
      },
      annotations: WRITE,
    },
    (a) => run(() => createItem("journal", toFields(a)))
  );

  server.registerTool(
    "update_journal_entry",
    {
      title: "Edit a journal entry",
      description:
        "Change a journal entry's fields, including moving it to another trip, its location or gallery. Only the fields you pass change. If it is published, the change is live at once.",
      inputSchema: {
        id: z.string().describe("Journal entry id or slug"),
        title: common.title.optional(),
        content: common.content.optional(),
        tags: common.tags.optional(),
        slug: common.slug.optional(),
        cover_image: common.cover_image.optional(),
        author: common.author.optional(),
        published_at: common.published_at.optional(),
        trip_id: journalExtra.trip_id.optional(),
        location: journalExtra.location.optional(),
        gallery: journalExtra.gallery.optional(),
      },
      annotations: WRITE,
    },
    (a) => run(() => updateItem("journal", a.id, toFields(a)))
  );

  server.registerTool(
    "create_trip",
    {
      title: "Create a draft trip",
      description: "Create a trip (a group of journal entries) as a draft.",
      inputSchema: {
        title: common.title,
        description: z.string().optional().describe("Plain-text description of the trip"),
        slug: common.slug.optional(),
        cover_image: common.cover_image.optional(),
        author: common.author.optional(),
        published_at: common.published_at.optional(),
      },
      annotations: WRITE,
    },
    (a) => run(() => createItem("trip", toFields(a)))
  );

  server.registerTool(
    "update_trip",
    {
      title: "Edit a trip",
      description: "Change a trip's title, description, slug, cover image, author or date. Only the fields you pass change.",
      inputSchema: {
        id: z.string().describe("Trip id or slug"),
        title: common.title.optional(),
        description: z.string().optional().describe("Plain-text description of the trip"),
        slug: common.slug.optional(),
        cover_image: common.cover_image.optional(),
        author: common.author.optional(),
        published_at: common.published_at.optional(),
      },
      annotations: WRITE,
    },
    (a) => run(() => updateItem("trip", a.id, toFields(a)))
  );

  server.registerTool(
    "create_quote",
    {
      title: "Add a quote (goes live at once)",
      description: "Add a quote. Quotes have no drafts, so it appears on the public site immediately.",
      inputSchema: {
        body: z.string().min(1).describe("The quote text"),
        author: z.string().min(1).describe('Who said it, e.g. "Morgan Engel"'),
        published_at: common.published_at.optional(),
      },
      annotations: WRITE,
    },
    (a) => run(() => createItem("quote", toFields(a)))
  );

  server.registerTool(
    "update_quote",
    {
      title: "Edit a quote",
      description: "Change a quote's text, author or date. The change is live at once.",
      inputSchema: {
        id: z.string(),
        body: z.string().min(1).optional(),
        author: z.string().min(1).optional(),
        published_at: common.published_at.optional(),
      },
      annotations: WRITE,
    },
    (a) => run(() => updateItem("quote", a.id, toFields(a)))
  );

  server.registerTool(
    "rename_tag",
    {
      title: "Rename a tag",
      description:
        "Rename a tag on every post and journal entry that has it. Renaming onto a tag that already exists merges the two.",
      inputSchema: { from: z.string().min(1), to: z.string().min(1) },
      annotations: WRITE,
    },
    (a) => run(() => renameTag(a.from, a.to))
  );

  server.registerTool(
    "upload_image",
    {
      title: "Upload an image",
      description:
        "Store an image on the site and get its URL, to use in content (<img src>), as a cover_image, or in a journal gallery. Give either a public https URL to copy, or the image bytes as base64. PNG, JPEG, GIF, WebP or AVIF, up to 15 MB.",
      inputSchema: {
        url: z.string().url().optional().describe("Public https URL of the image to copy onto the site"),
        data_base64: z.string().optional().describe("The image file, base64-encoded"),
        content_type: z
          .enum(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"])
          .optional()
          .describe("Required with data_base64"),
      },
      annotations: { ...WRITE, openWorldHint: true },
    },
    (a) =>
      run(async () => {
        if (!!a.url === !!a.data_base64) throw new Error("Give exactly one of url or data_base64");
        if (a.url) {
          const img = await fetchImage(a.url);
          return { url: await storeImage(img.bytes, img.contentType) };
        }
        if (!a.content_type) throw new Error("content_type is required with data_base64");
        const b64 = a.data_base64!.replace(/^data:[^,]*,/, "");
        if (b64.length > (MAX_IMAGE_BYTES * 4) / 3 + 4) throw new Error("Image is larger than 15 MB");
        return { url: await storeImage(Buffer.from(b64, "base64"), a.content_type) };
      })
  );

  // ---- Publishing and deleting: separate tools, so each can need approval ----

  server.registerTool(
    "publish_item",
    {
      title: "Publish",
      description:
        "Put a draft post, journal entry or trip on the public site. Keeps its publish date if it has one, otherwise uses now; pass published_at to set it.",
      inputSchema: {
        kind: publishableKind,
        id: z.string().describe("Id or slug"),
        published_at: common.published_at.optional(),
      },
      annotations: { ...WRITE, idempotentHint: true },
    },
    (a) => run(() => setStatus(a.kind, a.id, "published", a.published_at))
  );

  server.registerTool(
    "unpublish_item",
    {
      title: "Unpublish",
      description: "Take a post, journal entry or trip off the public site and back to a draft. Nothing is deleted.",
      inputSchema: { kind: publishableKind, id: z.string().describe("Id or slug") },
      annotations: { ...WRITE, idempotentHint: true },
    },
    (a) => run(() => setStatus(a.kind, a.id, "draft"))
  );

  server.registerTool(
    "delete_item",
    {
      title: "Delete permanently",
      description:
        "Permanently delete a post, journal entry, trip or quote. This can't be undone. Deleting a trip keeps its journal entries. Prefer unpublish_item unless deletion was asked for.",
      inputSchema: { kind: kindSchema as z.ZodType<Kind>, id: z.string().describe("Id or slug") },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    (a) => run(() => deleteItem(a.kind, a.id))
  );

  return server;
}
