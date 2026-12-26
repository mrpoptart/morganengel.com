import { describe, expect, it } from "vitest";
import { prepareContent, sanitizeHtml } from "./sanitize";

describe("sanitizeHtml", () => {
  it("keeps the editor's markup", () => {
    const html =
      '<p>Hi <strong>there</strong> <a href="https://x.com">link</a></p><img src="https://img/x.png" alt="x">' +
      '<p class="caption">cap</p><blockquote><p>q</p><footer class="attribution">Me</footer></blockquote>' +
      '<div data-youtube-video=""><iframe src="https://www.youtube.com/embed/abc"></iframe></div>';
    expect(sanitizeHtml(html)).toBe(html);
  });

  it("strips scripts, handlers and javascript: links", () => {
    const out = sanitizeHtml(
      '<p onclick="x()">a<script>alert(1)</script></p><a href=" javascript:alert(1)">b</a>' +
        '<img src="x" onerror="alert(1)"><iframe src="https://evil.example"></iframe>'
    );
    expect(out).not.toMatch(/script|onclick|onerror|javascript|evil/);
    expect(out).toContain("<p>a</p>");
  });
});

describe("prepareContent", () => {
  it("highlights code blocks like the editor", () => {
    const out = prepareContent('<pre><code class="language-js">const a = 1 &lt; 2;</code></pre>');
    expect(out).toContain("hljs");
    expect(out).toContain('<span class="hljs-keyword">const</span>');
    expect(out).toContain("&lt;");
  });
});

describe("sanitizeHtml inside raw-text elements", () => {
  it("cleans tags hidden in <pre> and <noscript>", () => {
    const out = sanitizeHtml('<pre><img src=x onerror="alert(1)"></pre><noscript><p>x</p></noscript>');
    expect(out).not.toMatch(/onerror|noscript/);
  });
});
