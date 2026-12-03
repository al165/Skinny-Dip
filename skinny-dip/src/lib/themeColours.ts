// A glow colour per theme: each theme gets its own hue, spread evenly round the colour wheel.

/** Where the first theme's hue starts (degrees); the rest follow at equal steps. */
const START_HUE = 330;

/**
 * Hues for every theme in the corpus, keyed by DIP id. The ids are sorted first, so the seeds panel's
 * shuffle (or any order the API returns) never changes a theme's colour. With n themes the hues are
 * 360/n degrees apart: as far apart as they can be, for any number of themes.
 *
 * The cost of even spacing: when the corpus gains or loses a theme (a rebuild), the other themes'
 * hues shift to make room. They stay fixed for as long as the theme list does.
 */
export function themeHues(ids: string[]): Record<string, number> {
    const sorted = [...new Set(ids)].sort();
    return Object.fromEntries(sorted.map((id, i) => [id, (START_HUE + (i * 360) / sorted.length) % 360]));
}

/** A hue for a theme missing from the list (not loaded yet, or the load failed): from a hash of its id,
 *  so it is at least the same every time. */
export function fallbackHue(id: string): number {
    let h = 0;
    for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return h % 360;
}
