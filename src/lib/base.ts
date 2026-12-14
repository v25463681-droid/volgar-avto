/** Public base path of the site ("/" locally, "/<repo>/" on GitHub Pages). */
export const BASE = import.meta.env.BASE_URL;
/** Router basename: the base without its trailing slash. */
export const basename = BASE.replace(/\/$/, '') || '/';
/** Plain-anchor URL inside the site, e.g. siteHref('#contacts') or siteHref('booking/1'). */
export const siteHref = (path = '') => BASE + path.replace(/^\//, '');