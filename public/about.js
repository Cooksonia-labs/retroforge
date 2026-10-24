/*
 * about.js -- the chrome, and nothing else.
 *
 * /about is static prose. It needs no fetch, no state and no behaviour of its
 * own; the only reason it has a module at all is that every page calls
 * initChrome() to apply the saved theme, wire the toggle and fill in the
 * footer year. Without it the page would ignore a dark-mode choice the rest of
 * the site honours.
 */

import { initChrome } from './app.js';

initChrome();
