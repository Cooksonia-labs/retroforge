/*
 * last-word.js -- the sentence every install path ends on.
 *
 * "insert it and turn the console on."
 *
 * Prompt 45 asks for that one line at the end of every route: the web button,
 * the zip fallback, `forge install`, `forge burn`, and the printed burn
 * instructions. It is the whole point of the feature stated in eight words --
 * nothing left to arrange, nothing left to read, put it in and play.
 *
 * IT LIVES IN A CONSTANT BECAUSE IT HAS TO BE DUPLICATED. public/ is served
 * to a browser and cli/ is published as a standalone npm package, so they
 * cannot import each other -- the same split that forced two zip readers.
 * public/last-word.js is the other copy, and a test asserts the two are BYTE
 * IDENTICAL, the way test/public/install.test.js already pins TARGETS across
 * that boundary.
 *
 * So: change it here and the test tells you about the other one. Reword it in
 * one place only and the suite goes red, which is the point -- five surfaces
 * that nearly agree is worse than five that agree, because the user who sees
 * two of them learns that the wording means nothing.
 */

/** The last thing a person reads before they go and play the game. */
export const INSERT_AND_TURN_ON = 'insert it and turn the console on.';
