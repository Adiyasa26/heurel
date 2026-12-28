/** Pages that ask "are you human?", by the names their makers give them. */
const MARKERS: ReadonlyArray<RegExp> = [
  /_cf_chl_opt|cf-browser-verification|id="challenge-error-text"/,
  /captcha-delivery\.com\/|px-captcha|_Incapsula_Resource|\/_sec\/cp_challenge\//,
  /awsWafCookieDomainList|id="anubis_challenge"|sucuri_cloudproxy_js/,
  /<title[^>]*>\s*(?:just a moment\.*|attention required!|are you a (?:robot|human)|robot check|pardon our interruption|verify(?:ing)? (?:that )?you are (?:a )?human|human verification|security check(?:point)?)/i,
];

/** The start of a page is enough: such a page is small, and says what it is at its top. */
export const HUMAN_CHECK_SCAN_CHARS = 256 * 1024;

export const isHumanCheck = (html: string) => {
  const start = html.slice(0, HUMAN_CHECK_SCAN_CHARS);
  return MARKERS.some((marker) => marker.test(start));
};
