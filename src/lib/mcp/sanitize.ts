import { parse, type HTMLElement } from "node-html-parser";
import hljs from "highlight.js";

// HTML written through the MCP connection is rendered on public pages with
// dangerouslySetInnerHTML, same as the editor's. The editor can only produce a
// fixed set of elements, but a model can be talked into writing anything, so
// strip what could run code on the site: scripts, event handlers, javascript:
// links, and iframes other than YouTube embeds.

const DROP_TAGS = new Set(["script", "style", "noscript", "template", "object", "embed", "link", "meta", "base", "form"]);
const URL_ATTRS = ["href", "src", "xlink:href", "action", "formaction", "poster"];
const YOUTUBE_SRC = /^https:\/\/(www\.)?(youtube\.com|youtube-nocookie\.com)\/embed\//i;

// node-html-parser treats <pre> (and <noscript>) content as raw text by
// default, which would hide tags inside them from the cleaner. Parse them as
// HTML; only script and style stay raw, and those are dropped whole.
const PARSE_OPTIONS = { comment: false, blockTextElements: { script: true, style: true } };

function isUnsafeUrl(value: string): boolean {
  // Browsers ignore control characters and whitespace inside a scheme.
  const v = value.replace(/[\u0000-\u0020]/g, "").toLowerCase();
  return v.startsWith("javascript:") || v.startsWith("vbscript:") || v.startsWith("data:text/html");
}

function clean(el: HTMLElement) {
  for (const child of [...el.childNodes]) {
    if (child.nodeType !== 1) continue;
    const node = child as HTMLElement;
    const tag = node.rawTagName?.toLowerCase();
    if (tag && DROP_TAGS.has(tag)) {
      node.remove();
      continue;
    }
    if (tag === "iframe" && !YOUTUBE_SRC.test(node.getAttribute("src") ?? "")) {
      node.remove();
      continue;
    }
    for (const name of Object.keys(node.attributes)) {
      const lower = name.toLowerCase();
      if (lower.startsWith("on") || lower === "srcdoc") node.removeAttribute(name);
      else if (URL_ATTRS.includes(lower) && isUnsafeUrl(node.getAttribute(name) ?? "")) {
        node.removeAttribute(name);
      }
    }
    clean(node);
  }
}

export function sanitizeHtml(html: string): string {
  const root = parse(html, PARSE_OPTIONS);
  clean(root);
  return root.toString();
}

/**
 * Server version of highlightHtml (which needs the browser's DOMParser): the
 * editor stores code blocks already highlighted, so do the same here.
 */
export function highlightCode(html: string): string {
  if (!html.includes("<pre")) return html;
  const root = parse(html, PARSE_OPTIONS);
  for (const code of root.querySelectorAll("pre code")) {
    if (code.parentNode?.rawTagName?.toLowerCase() !== "pre") continue;
    const lang = (code.getAttribute("class") ?? "").match(/language-(\S+)/)?.[1];
    const text = code.text;
    if (!lang || lang === "plaintext" || !hljs.getLanguage(lang)) {
      code.set_content(escapeText(text));
      continue;
    }
    code.set_content(hljs.highlight(text, { language: lang, ignoreIllegals: true }).value);
    code.classList.add("hljs");
  }
  return root.toString();
}

function escapeText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Everything done to HTML content before it is saved. */
export function prepareContent(html: string): string {
  return highlightCode(sanitizeHtml(html));
}
