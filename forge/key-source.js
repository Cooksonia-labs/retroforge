/*
 * key-source.js -- which Anthropic key paid for a run.
 *
 * SPLIT OUT OF forge/game-json.js, which Prompt 37 pushed from 460 lines to
 * 511 -- over the repo's 500-line guidance, and over it because of this.
 * Same move bearer.js made out of auth.js: when a cohesive piece is what
 * takes a file past the limit, the piece leaves.
 *
 * It is a seam rather than a shelf. `keySource` is a field of the record, so
 * game-json.js validates it and writes it -- but the MEANING of the field is
 * read by things that have no business importing the record writer:
 * server/metering.js sums the cap with it, server/admin.js draws the page
 * with it, server/create.js decides a run with it, forge/cli.js validates a
 * flag with it. Four callers for three constants and one predicate.
 *
 * ABSENT MEANS "house", and that is a reading of history rather than a
 * convenient default -- every run that predates Prompt 37 was on the house
 * key, because there was no other kind. The same shape as `target`'s
 * absent-means-`wii` and `visibility`'s absent-means-public: an old record is
 * not missing information, it is a record from a time when the question had
 * one answer.
 */

/** The operator's key, which is what every run before Prompt 37 used. */
export const KEY_HOUSE = 'house';

/** The caller's own, stored by server/byok.js and billed to them. */
export const KEY_BYOK = 'byok';

/** Frozen and closed. An unrecognised value is refused, never coerced. */
export const KEY_SOURCES = Object.freeze([KEY_HOUSE, KEY_BYOK]);

/**
 * Was this run paid for by the operator?
 *
 * ONE READING, THREE CALLERS, AND THAT IS THE POINT. server/metering.js sums
 * records to decide whether the cap has been hit; server/admin.js sums the
 * same records to draw the page; both must agree, and server/admin.js:107
 * already says so in as many words. Two copies of `record.keySource !==
 * 'byok'` is exactly how they would stop agreeing.
 *
 * Takes a record, or null, or something unparseable, because that is what
 * every caller has -- a game directory with no readable game.json is a normal
 * thing on disk and must not throw here.
 *
 * ABSENT IS TRUE. A record with no `keySource` is a pre-Prompt-37 run and the
 * house paid for it. The direction matters: reading absent as BYOK would make
 * every historical run invisible to the cap, which is the failure that lets a
 * bill run away unnoticed.
 */
export function isHouseRun(record) {
    return record?.keySource !== KEY_BYOK;
}
