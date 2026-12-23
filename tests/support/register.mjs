// Lets plain Node load app files: the "@/" alias, "server-only" and "next/server". Used by scripts/gate.mjs.
import { registerHooks } from 'node:module';
import fs from 'node:fs';

const SRC = new URL('../../src/', import.meta.url);

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true };
        if (specifier === 'next/server') return nextResolve('next/server.js', context);
        if (specifier.startsWith('@/')) {
            const url = new URL(specifier.slice(2), SRC);
            return nextResolve(fs.statSync(url, { throwIfNoEntry: false })?.isFile() ? url.href : `${url.href}.js`, context);
        }
        return nextResolve(specifier, context);
    },
});
