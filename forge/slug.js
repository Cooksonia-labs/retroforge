/*
 * slug.js -- turning a sentence into the three names a game needs.
 *
 * A prompt like "pong but the paddles are sharks" has to become:
 *
 *   slug         pong-but-the-paddles-are-sharks   the directory, the Makefile
 *                                                  TARGET, the .dol name, the
 *                                                  HBC app folder, the save file
 *   title        PONG PADDLES SHARKS               the title screen and the icon
 *   description  pong but the paddles are sharks   meta.xml, for the HBC list
 *
 * All three are derived deterministically: the same prompt always produces the
 * same names, so re-running forge on a prompt lands in the same place instead
 * of scattering near-duplicate directories.
 */

/*
 * 40 rather than "as long as it likes". The slug becomes a save-file name
 * through SAVE_NAME, and hiscore.c builds its path into a 128-byte buffer
 * (`static char path_buffer[128]`, roots up to "sd:/retroforge" plus "/" and
 * ".hi"). 40 leaves that nowhere near the edge -- and on overflow hiscore_mount
 * skips the root silently, so the symptom would be a game that just never
 * saves.
 */
export const SLUG_MAX = 40;

/*
 * 20 characters, and this one is measured rather than chosen for looks.
 * hud_draw_title() draws GAME_TITLE through text_draw_centred() at scale 3.0
 * (e.g. templates/platformer/source/hud.c), the font is 8x8, so a character is
 * 24px wide. The framebuffer is 640px, which puts the hard ceiling at 26
 * characters -- and because the text is CENTRED, going over spills off both
 * edges at once. 20 characters is 480px, leaving a margin either side.
 */
export const TITLE_MAX = 20;

/* meta.xml's short_description is the one-line blurb in the Homebrew Channel
 * list, which has very little room for it. */
export const SHORT_DESCRIPTION_MAX = 32;
export const LONG_DESCRIPTION_MAX = 400;

/*
 * Dropped from the TITLE only -- never from the slug, which stays a faithful
 * reading of the prompt so a human can still recognise their own sentence in a
 * directory listing. "pong but the paddles are sharks" has 31 characters of
 * title in it and room for 20; "PONG PADDLES SHARKS" is a better use of those
 * 20 than "PONG BUT THE PADDLES", which is what truncating in order gives.
 */
const TITLE_STOPWORDS = new Set([
    'a', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'for', 'from',
    'in', 'into', 'is', 'it', 'its', 'of', 'on', 'or', 'that', 'the', 'their',
    'then', 'there', 'they', 'this', 'to', 'where', 'which', 'with',
]);

/*
 * Strips accents so that "piñata" becomes "pinata" rather than "pi-ata".
 * NFKD splits a letter into its base plus a combining mark; the range below is
 * exactly those marks.
 */
function foldDiacritics(text) {
    return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
}

function words(prompt) {
    return foldDiacritics(String(prompt))
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 0);
}

/*
 * Truncating a slug mid-word gives names like "pong-but-the-padd". Cutting at
 * the last hyphen before the limit keeps it readable. A single word longer than
 * the limit has no hyphen to cut at and is truncated hard -- which is the right
 * answer for one 60-character word.
 */
function capAtWordBoundary(slug, max) {
    if (slug.length <= max) {
        return slug;
    }
    const cut = slug.slice(0, max + 1);
    const lastHyphen = cut.lastIndexOf('-');
    return lastHyphen > 0 ? cut.slice(0, lastHyphen) : slug.slice(0, max);
}

export class SlugError extends Error {}

/*
 * The directory name, and through it the Makefile TARGET, the .dol filename,
 * the HBC app folder and the save file. Restricted to [a-z0-9-] because that
 * set is safe in all four of those places at once -- and because it cannot
 * produce "." or ".." and so cannot escape games/.
 */
export function slugify(prompt) {
    const slug = capAtWordBoundary(words(prompt).join('-'), SLUG_MAX);

    /*
     * Thrown rather than defaulted to something like "game". A prompt of "???"
     * or one written entirely in a script this function folds away is a prompt
     * forge did not understand, and inventing a name for it would put a
     * directory on disk that the person who typed it cannot recognise.
     */
    if (slug.length === 0) {
        throw new SlugError(
            `cannot make a game name out of ${JSON.stringify(String(prompt))} -- ` +
            'a prompt needs at least one letter or digit in it',
        );
    }
    return slug;
}

/*
 * The title screen and the icon. Uppercase because every template's HUD text is
 * uppercase (the 8x8 font has one case), so lowercase here would just be
 * silently upper-cased on screen and look like a bug in this function.
 */
export function deriveTitle(prompt) {
    const all = words(prompt);
    if (all.length === 0) {
        throw new SlugError(
            `cannot make a game title out of ${JSON.stringify(String(prompt))}`,
        );
    }

    /* Content words first; fall back to the lot when a prompt is nothing but
     * stopwords ("to the end of the line"), because an empty title is worse
     * than a dull one. */
    const content = all.filter((w) => !TITLE_STOPWORDS.has(w));
    const chosen = content.length > 0 ? content : all;

    const kept = [];
    let length = 0;
    for (const word of chosen) {
        const added = kept.length === 0 ? word.length : word.length + 1;
        if (length + added > TITLE_MAX) {
            break;
        }
        kept.push(word);
        length += added;
    }

    /* Every candidate word was itself longer than the whole budget. */
    if (kept.length === 0) {
        kept.push(chosen[0].slice(0, TITLE_MAX));
    }

    return kept.join(' ').toUpperCase();
}

/* meta.xml keeps the prompt as typed -- this is the one place the player's own
 * sentence survives intact, so it is only trimmed, never folded or stripped. */
export function deriveShortDescription(prompt) {
    const text = String(prompt).replace(/\s+/g, ' ').trim();
    if (text.length <= SHORT_DESCRIPTION_MAX) {
        return text;
    }
    const cut = text.slice(0, SHORT_DESCRIPTION_MAX - 1);
    const lastSpace = cut.lastIndexOf(' ');
    return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd()}...`;
}

export function deriveLongDescription(prompt, templateName) {
    const text = String(prompt).replace(/\s+/g, ' ').trim();
    const sentence =
        `${text}. Forged from the ${templateName} template: a complete game with a ` +
        'title screen, a rising difficulty curve, a boss, both endings, lives, ' +
        'looping music and a high score saved to SD.';
    return sentence.length <= LONG_DESCRIPTION_MAX
        ? sentence
        : `${sentence.slice(0, LONG_DESCRIPTION_MAX - 1).trimEnd()}...`;
}
