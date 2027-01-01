// What a reader sees of a page rendered on the server: its words, with the markup and HTML escapes taken out.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

export const words = (html: string) =>
  html
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/[<>]/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/** The page's HTML, and its words. Effects don't run on the server, so nothing is fetched. */
export function render(page: ReactElement) {
  const html = renderToStaticMarkup(page);
  return { html, text: words(html) };
}
