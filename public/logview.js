/*
 * logview.js -- putting a forge log on a page, in one place.
 *
 * Extracted from forge.js in Prompt 24 because a second page needs it: the
 * game page now shows the last lines of a FAILED build, and the one thing
 * worse than no log panel is two log panels that colour the same compiler
 * error differently. The home page watches a build live over SSE and the game
 * page reads a finished one over JSON, but what a line MEANS is the same
 * question in both.
 *
 * Split into a pure half and a DOM half on purpose. classifyLogLine is a
 * string in, one of four class names out, so `node --test` can exercise the
 * patterns with no browser -- which matters because the patterns are the part
 * that can be quietly wrong. A mis-classified line is not an error anywhere;
 * it just renders in the wrong colour and nobody notices.
 *
 * NOTHING HERE ASSIGNS MARKUP. These strings are whatever a stranger typed
 * into the prompt box: forge echoes the prompt verbatim into forge-log.md and
 * it comes back out through this function. textContent, always --
 * test/public/no-html-sinks.test.js scans this file along with the rest.
 */

/*
 * The three patterns, carried over from forge.js unchanged.
 *
 * `err` before `ok` matters: a line can contain both, and "undefined
 * reference to ..." in a link failure is an error even though the log line
 * announcing the attempt said BUILT. First match wins, worst news first.
 */
const ERR = /\berror\b|\bError\b|^make: \*\*\*|undefined reference/;
/*
 * `\bverified\b`, not `verified`. The unbounded version matched inside
 * **UNVERIFIED**, and forge echoes its own system prompt into the log, which
 * contains the line
 *
 *     `input_from_stick()`'s angle convention is **unverified on hardware**
 *
 * so a caveat rendered green as though something had been confirmed. Carried
 * over from forge.js, where it had been wrong since Prompt 22 and was
 * invisible: a mis-coloured line is not an error, it is just the wrong colour.
 * Extracting this to test it is what found it.
 *
 * The \b in ERR already does this job -- it is why `-Werror` in prose does not
 * read as an error.
 */
const OK = /BUILT|FORGED|\bverified\b|-> dist\//;
const OK_TIMING = /ok in /;
const DIM = /^(> |- \*\*|#|\s*$)/;

/**
 * Which console class a log line belongs in.
 *
 * @param {string} text one raw line of forge-log.md
 * @returns {'err'|'ok'|'dim'|''} '' meaning ordinary output, no class
 */
export function classifyLogLine(text) {
    /*
     * String() is defensive clarity, not load-bearing, and that is measured
     * rather than assumed: RegExp.prototype.test coerces its own argument, so
     * for undefined, null, a number, a boolean, an array and a plain object
     * the classification is IDENTICAL with or without this call. Removing it
     * is an equivalent mutation and survives the suite, which is the correct
     * outcome -- the only input that distinguishes the two is a Symbol, where
     * the raw form throws TypeError, and a Symbol cannot arrive from an SSE
     * event or a JSON array. Kept because the intent is worth stating; not
     * chased with a test for an input nothing produces.
     */
    const line = String(text);
    if (ERR.test(line)) {
        return 'err';
    }
    if (OK.test(line) || OK_TIMING.test(line)) {
        return 'ok';
    }
    if (DIM.test(line)) {
        return 'dim';
    }
    return '';
}

/**
 * Append one line to a `.console` container.
 *
 * Keeps the container pinned to the bottom only if it was ALREADY at the
 * bottom, measured before the append -- so a build scrolling past does not
 * yank the view away from somebody reading further up.
 *
 * @returns {HTMLElement} the line, so a caller can assert on it
 */
export function appendLogLine(container, text) {
    const atBottom =
        container.scrollHeight - container.scrollTop - container.clientHeight < 40;

    const line = document.createElement('div');
    const kind = classifyLogLine(text);
    if (kind !== '') {
        line.className = kind;
    }
    line.textContent = text;
    container.append(line);

    if (atBottom) {
        container.scrollTop = container.scrollHeight;
    }
    return line;
}

/**
 * Replace a container's contents with these lines.
 *
 * For the game page, which gets a finished log in one JSON response rather
 * than a line at a time. replaceChildren first, so re-rendering cannot double
 * the log.
 */
export function renderLog(container, lines) {
    container.replaceChildren();
    for (const line of lines) {
        appendLogLine(container, line);
    }
    /* A finished log is read from the end -- that is where the failure is. */
    container.scrollTop = container.scrollHeight;
}
