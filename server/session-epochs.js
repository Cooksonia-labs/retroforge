/*
 * session-epochs.js -- one number per account, so a stateless session can be
 * revoked (Prompt 55).
 *
 * A session cookie is a signed token: the server keeps nothing per session,
 * which is why signing out could only ever clear the cookie in the browser
 * that asked. A copy of the cookie -- taken off a shared machine, out of a
 * backup, by a malicious extension -- kept working for its thirty days.
 *
 * Every token now carries the account's epoch when it was issued, and reads
 * only while that epoch is current. "Sign out everywhere" adds one, and every
 * older token stops reading on its next request. Accounts that never bumped
 * are at epoch 0 and are not in the file at all, so the file holds only the
 * people who have used the button.
 *
 * Stored with the other secrets under state/ (mode 0600 via secret-file.js):
 * it holds no credential, but it is account metadata and lives with its kind.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ensureSecretDir, writeSecretFile } from './secret-file.js';

export const EPOCHS_FILE = 'session-epochs.json';

export function createEpochStore({ dir }) {
    const path = join(dir, EPOCHS_FILE);
    let cache = null;
    let damaged = false;

    function load() {
        if (cache) return cache;
        cache = {};
        if (existsSync(path)) {
            try {
                const parsed = JSON.parse(readFileSync(path, 'utf8'));
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
                for (const [who, n] of Object.entries(parsed)) {
                    if (Number.isSafeInteger(n) && n > 0) cache[who] = n;
                }
            } catch {
                /* A damaged file must not sign everybody in. Every account
                 * reads as an epoch no token carries, so every session ends
                 * until the file is repaired or rewritten by a bump. That is
                 * loud and safe; the reverse would be quiet and not. */
                damaged = true;
            }
        }
        return cache;
    }

    return {
        get(subject) {
            const all = load();
            if (damaged) return -1;
            return all[subject] ?? 0;
        },
        bump(subject) {
            const all = load();
            damaged = false;
            all[subject] = (all[subject] ?? 0) + 1;
            ensureSecretDir(dir);
            writeSecretFile(path, `${JSON.stringify(all, null, 2)}\n`);
            return all[subject];
        },
    };
}
