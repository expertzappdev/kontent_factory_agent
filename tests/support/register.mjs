// Lets plain Node load app files: the "@/" alias, "server-only" and "next/server". Used by scripts/gate.mjs.
import { registerHooks } from 'node:module';
import fs from 'node:fs';

const SRC = new URL('../../src/', import.meta.url);

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true };
        if (specifier === 'next/server') return nextResolve('next/server.js', context);
        // Like Next, app files may leave out ".js".
        const base = specifier.startsWith('@/') ? new URL(specifier.slice(2), SRC)
            : specifier.startsWith('.') && context.parentURL?.startsWith(SRC.href) ? new URL(specifier, context.parentURL) : null;
        if (base) return nextResolve(fs.statSync(base, { throwIfNoEntry: false })?.isFile() ? base.href : `${base.href}.js`, context);
        return nextResolve(specifier, context);
    },
});
