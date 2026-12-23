import {
  collection,
  doc,
  getDocs,
  getDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  Timestamp,
} from "firebase/firestore";
import { db } from "./firebase";
import { withTimeout } from "./withTimeout";
import { refreshPublicSite } from "./refreshPublicSite";
import { ensureSlug } from "./slug";
import type { Post } from "@/types/post";

const postsRef = collection(db, "posts");

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function generateExcerpt(html: string, maxLength = 160): string {
  // Turn line breaks and block boundaries into spaces so adjacent
  // paragraphs don't run together; inline tags are stripped without a space.
  const withBreaks = html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(p|div|h[1-6]|li|blockquote|figcaption|tr|section)>/gi, " ");
  const text = decodeHtmlEntities(withBreaks.replace(/<[^>]+>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength).replace(/\s+\S*$/, "") + "...";
}

export async function getPublishedPosts(max?: number): Promise<Post[]> {
  const q = max
    ? query(
        postsRef,
        where("status", "==", "published"),
        orderBy("publishedAt", "desc"),
        limit(max)
      )
    : query(
        postsRef,
        where("status", "==", "published"),
        orderBy("publishedAt", "desc")
      );

  const snapshot = await getDocs(q);
  return snapshot.docs.map((d) => ({ id: d.id, ...d.data() } as Post));
}

export async function getAllPosts(): Promise<Post[]> {
  const q = query(postsRef, orderBy("publishedAt", "desc"));
  const snapshot = await getDocs(q);
  return snapshot.docs.map((d) => ({ id: d.id, ...d.data() } as Post));
}

export async function getPostBySlug(slug: string): Promise<Post | null> {
  const q = query(postsRef, where("slug", "==", slug), limit(1));
  const snapshot = await getDocs(q);
  if (snapshot.empty) return null;
  const d = snapshot.docs[0];
  return { id: d.id, ...d.data() } as Post;
}

export async function getPostById(id: string): Promise<Post | null> {
  const d = await getDoc(doc(db, "posts", id));
  if (!d.exists()) return null;
  return { id: d.id, ...d.data() } as Post;
}

export async function createPost(data: {
  title: string;
  content: string;
  tags: string[];
  status: "draft" | "published";
  author?: string;
  publishedAt?: Date;
}): Promise<string> {
  const now = Timestamp.now();
  const publishedAt =
    data.status === "published"
      ? data.publishedAt
        ? Timestamp.fromDate(data.publishedAt)
        : now
      : null;
  const payload: Record<string, unknown> = {
    title: data.title,
    slug: ensureSlug(undefined, data.title),
    content: data.content,
    excerpt: generateExcerpt(data.content),
    tags: data.tags,
    status: data.status,
    publishedAt,
    createdAt: now,
    updatedAt: now,
  };
  if (data.author) payload.author = data.author;
  const docRef = await withTimeout(addDoc(postsRef, payload));
  await refreshPublicSite();
  return docRef.id;
}

export async function updatePost(
  id: string,
  data: Partial<{
    title: string;
    content: string;
    tags: string[];
    status: "draft" | "published";
    slug: string;
    publishedAt: Date;
  }>,
  { refresh = true }: { refresh?: boolean } = {}
): Promise<void> {
  const updates: Record<string, unknown> = {
    ...data,
    updatedAt: Timestamp.now(),
  };

  // Never persist an empty slug (would make the post unreachable).
  if (data.slug !== undefined) {
    updates.slug = ensureSlug(data.slug, data.title ?? "");
  }

  if (data.content) {
    updates.excerpt = generateExcerpt(data.content);
  }

  if (data.publishedAt) {
    updates.publishedAt = Timestamp.fromDate(data.publishedAt);
  } else if (data.status === "published") {
    const existing = await getPostById(id);
    if (existing && !existing.publishedAt) {
      updates.publishedAt = Timestamp.now();
    }
  }

  await withTimeout(updateDoc(doc(db, "posts", id), updates));
  if (refresh) await refreshPublicSite();
}

export async function getAllTags(): Promise<string[]> {
  const snapshot = await getDocs(postsRef);
  const tagSet = new Set<string>();
  snapshot.docs.forEach((d) => {
    const data = d.data();
    if (Array.isArray(data.tags)) {
      data.tags.forEach((t: string) => tagSet.add(t));
    }
  });
  return Array.from(tagSet).sort();
}

export async function deletePost(id: string): Promise<void> {
  await deleteDoc(doc(db, "posts", id));
  await refreshPublicSite();
}
