/** As much as a page's address may have; longer ones break in browsers and servers alike. */
const MAX_CHARS = 2_000;
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/** An address as a learner types it, `react.dev/learn` included. Undefined when it is none. */
export function parsePageAddress(text: string): URL | undefined {
  const trimmed = text.trim();
  if (trimmed === "" || /\s/.test(trimmed)) return undefined;
  const address = SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (address.length > MAX_CHARS || !URL.canParse(address)) return undefined;
  const url = new URL(address);
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  if (url.username !== "" || url.password !== "") return undefined;
  // One word is a name in somebody's own network, or no address at all.
  const isName = /[.:]/.test(url.hostname) || url.hostname === "localhost";
  return isName && url.href.length <= MAX_CHARS ? url : undefined;
}

/** What the learner and the tutor see of an address. Never more: the rest can hold a key. */
export const pageSite = (url: URL) => url.hostname.replace(/^www\.(?=.+\.)/, "").slice(0, 253);

/** Some pages build themselves from what is behind `#`; elsewhere it is only a place in the page. */
export const pageRoute = (url: URL) => (/^#[/!]/.test(url.hash) ? url.hash : "");

/** Equal for two addresses of the same page. */
export const pageAddressKey = (url: URL) =>
  `${url.host.replace(/:(?:80|443)$/, "")}${url.pathname.replace(/\/+$/, "")}${url.search}${pageRoute(url)}`;
