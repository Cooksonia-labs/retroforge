/*
 * headers.js -- the response headers every page and API answer carries.
 *
 * Deliberately small, because a Content-Security-Policy that names script
 * sources would have to be kept in step with every CDN pin in public/ and
 * would break the IDE the day it drifted. These four change nothing a page
 * does and close what can be closed without that:
 *
 *   - frame-ancestors 'self': no other site can put Quovel in a frame. The
 *     device-approval page is a single button that grants a token, which is
 *     the textbook target for clickjacking. SameSite=Lax already keeps the
 *     session cookie out of a cross-site frame; this makes it not depend on
 *     that. 'self' rather than 'none' because game.html frames /play/.
 *   - X-Frame-Options SAMEORIGIN: the same rule for browsers that predate
 *     frame-ancestors.
 *   - X-Content-Type-Options nosniff: a file is what its Content-Type says.
 *     source.js already set it on one route; now every response has it.
 *   - Referrer-Policy strict-origin-when-cross-origin: a slug or a device
 *     code in a URL does not leave the site in a Referer header.
 *
 * Strict-Transport-Security belongs to the TLS terminator (the Caddyfile),
 * because this process may be serving plain HTTP on loopback.
 */
export const SECURITY_HEADERS = Object.freeze({
    'Content-Security-Policy': "frame-ancestors 'self'",
    'X-Frame-Options': 'SAMEORIGIN',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
});

export function securityHeaders() {
    return (req, res, next) => {
        for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
            if (!res.hasHeader(name)) res.setHeader(name, value);
        }
        next();
    };
}
