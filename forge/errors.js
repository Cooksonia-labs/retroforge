/*
 * errors.js -- the one error type a caller of forge() has to know about.
 *
 * `ForgeError` means "the run failed for a reason worth reading", as opposed to
 * a bug in forge itself, which keeps its stack. cli.js prints the message of
 * the former and rethrows the latter.
 *
 * It lives in its own file because the phases throw their own subclasses --
 * PrepareError, FinishError -- and they are imported BY run.js, so they cannot
 * import from it without a cycle. Somebody calling forge() should not have to
 * know which internal phase gave up; catching ForgeError catches all of them.
 */

export class ForgeError extends Error {}
