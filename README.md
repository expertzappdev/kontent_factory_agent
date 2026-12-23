# KontentGro WhatsApp ad-lead agent

A lead messages us on WhatsApp, sends a website link, and gets 3 ready posts to publish on LinkedIn, Instagram and Facebook. No login.

The plan is one file and lives outside this repo: `~/.gemini/antigravity/brain/5d21cd76-a39a-4b39-95e2-6f9e4cb9b256/kontentgro_whatsapp_agent_plan.md`. Phases and their manual checks are in Section 12.

## Run it

1. `npm install`
2. Create a separate MySQL or MariaDB database and run `sql/001_init.sql` on it.
3. Copy `.env.example` to `.env.local` and fill it in.
4. `npm run dev`

## Phase gates

Work goes phase by phase. A phase is done only when its gate passes:

```
npm run gate -- 1
```

The gate checks that phase and all earlier ones: no stray files or unused code, lint, tests, production build, and the built app. Tests use a private MySQL that the gate starts in a temp folder and removes afterwards. It needs a MySQL 8 server binary; set `MYSQLD_BIN` if it is not at `~/.local/mysql/bin/mysqld`.

Tests for phase N go in `tests/phase-N`: `*.test.mjs` for code, `*.e2e.mjs` for the built app.

## Links for each way in

`npm run entry-link` prints the WhatsApp link for the landing page, demo and other gates. Add a gate in `src/lib/entry/entry-sources.js`.
