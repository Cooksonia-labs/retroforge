/*
 * headers.js -- the response headers every page and API answer carries.
 *
 *   - Content-Security-Policy: the site's whole policy since Prompt 55
 *     (security.js, mainCsp): scripts only from here and the one CDN whose
 *     files are pinned by SHA-512, no inline script, no plugins, no <base>,
 *     forms post only here, and nothing frames the site but itself. The
 *     earlier objection -- that naming script sources would drift with every
 *     CDN pin -- is met by naming the HOST, not the files: the files are
 *     pinned by integrity attributes, which scripts/check-cdn-pins.sh checks.
 *     A game's web build gets a policy of its own (files.js, playCsp).
 *   - X-Frame-Options SAMEORIGIN: frame-ancestors for older browsers. The
 *     device-approval page is a single button that grants a token, which is
 *     the textbook target for clickjacking.
 *   - X-Content-Type-Options nosniff: a file is what its Content-Type says.
 *   - Referrer-Policy strict-origin-when-cross-origin: a slug or a device
 *     code in a URL does not leave the site in a Referer header.
 *   - Permissions-Policy: the site itself uses no camera, microphone or
 *     location; a game frame is given only what it asks for in its allow="".
 *   - Cross-Origin-Opener-Policy same-origin: a page this site opens cannot
 *     reach back into it through window.opener.
 *
 * Strict-Transport-Security belongs to the TLS terminator (the Caddyfile),
 * because this process may be serving plain HTTP on loopback.
 */
import { mainCsp } from './security.js';

export function securityHeadersFor({ playOrigin = null } = {}) {
    return Object.freeze({
        'Content-Security-Policy': mainCsp({ playOrigin }),
        'X-Frame-Options': 'SAMEORIGIN',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        'Cross-Origin-Opener-Policy': 'same-origin',
    });
}

/** The headers with no play origin configured: what a test can compare to. */
export const SECURITY_HEADERS = securityHeadersFor();

export function securityHeaders(options = {}) {
    const headers = securityHeadersFor(options);
    return (req, res, next) => {
        for (const [name, value] of Object.entries(headers)) {
            if (!res.hasHeader(name)) res.setHeader(name, value);
        }
        next();
    };
}
