# KontentGro WhatsApp ad-lead agent

A lead messages us on WhatsApp or opens our website, gives a website link, and gets 3 ready posts to publish on LinkedIn, Instagram and Facebook. No login.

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

## Code from KontentGro

`src/core/` holds code copied from KontentGro. `src/core/core-source.json` lists every file, what was changed and the commit it came from. `npm run core-sync` fails if a plain copy was edited here, and lists files that KontentGro has changed since. It looks for KontentGro in `../KG`; set `KG_REPO` if it is elsewhere.

KontentGro keeps its models and style settings in its database. This app reads a saved copy, `src/core/core-config.json`. To take it (it only reads):

```
node --env-file=<KontentGro env file> scripts/core-snapshot.mjs production
```

The saved copy now comes from a developer's KontentGro database (`"source": "local"`), so take it from production before launch.

One setting is ours: Claude Sonnet 5.5, the latest Sonnet that Merge offers, writes and polishes the posts, whatever KontentGro uses. It is `WRITER` in the script, so it stays after every snapshot. A new model also needs its Merge name in `src/core/lib/ai/engine/providers.js`. OpenRouter is the backup only when `OPENROUTER_API_KEY` is filled in; without it, Merge is tried again.

## Check a brand by hand

`npm run brand -- https://example.com` runs the real category check, brand profile, logo and brief, and saves them in `storage/`. It needs the AI and search keys in `.env.local`, and each run costs a little.

## Read the posts by hand

`npm run posts -- example.com 1 1 1` writes the real posts for a brand saved by the command above. The numbers are LinkedIn, Instagram and Facebook posts and must add up to 3. It prints the posts and saves them next to the brand.

## Look at the images by hand

`npm run images -- example.com template.png` makes the 3 images for those posts and saves them in the same folder. The template is optional. Images cost more than text, about 5 US cents each by KontentGro's estimate, and a corrected image is paid for twice. `--limit=1` stops after one paid image, and `--only=Facebook` makes just that one.

## Check the quality

`npm run quality` makes no AI call and costs nothing. It scores every post saved by the commands above, shows time and cost, and writes `storage/quality/ab.html`. To compare with KontentGro, first save its 3 posts for the same site in `storage/kg-<site>/` as `1.txt`, `1.png`, `2.txt`, `2.png`, `3.txt`, `3.png` (LinkedIn, Instagram, Facebook). The page then shows both versions in random order without names, and `storage/quality/ab-key.json` says which is which. Do not share the key with the people who judge.

## Known package warnings

`npm audit` still lists `domutils` and `css-what`, which come with `cheerio`; no fixed `cheerio` exists yet. The risk is a hostile page that stalls the parser, so `src/lib/brand/limit-markup.js` cuts such pages first. The `parse5` overrides in `package.json` can go once `cheerio` ships newer parts.

## The bot

`src/lib/bot/bot.server.js` answers messages, one function per step (`brands.step`), and `messages.js` holds every sentence. A step changes only with a conditional update, so double taps and repeated deliveries do nothing. `src/lib/campaign/run-campaign.server.js` makes the posts in the background and saves every finished part, so a second run continues where the first one stopped.

Something must call this every 5 minutes: a crontab on a server, or an outside cron service. It publishes the posts that are due, retries a failed campaign once, picks up work from a server that was restarted, and does the jobs under "For the team" below:

```
*/5 * * * * curl -fsS -X POST -H "Authorization: Bearer <CRON_SECRET>" https://<app>/api/cron/tick
```

## Hosting on Vercel

The test version runs on Vercel's free plan. Vercel has no lasting disk, so `src/lib/storage.server.js` keeps files in a private Vercel Blob store when one is connected, and in `STORAGE_DIR` everywhere else. The routes that work after their answer may run for 300 seconds, the most the free plan allows. What is not finished by then, the next cron call continues.

The free plan's own cron runs only once a day, so an outside service such as cron-job.org sends the POST request from "The bot" every 5 minutes, with its `Authorization` header.

## The website funnel

A second way in, without WhatsApp. The pages are in KontentGro, at `https://kontentgro.com/resources/free-posts`. This app is only the API behind them: the bot, the database, the AI, the logins and the posting. The browser talks to KontentGro alone, and KontentGro's server calls `/api/funnel` here:

| Route | What it does |
|---|---|
| `POST /api/funnel/start` | `{ email, website }` starts a lead and gives a `session` |
| `GET`, `POST /api/funnel` | the screen to show now; one answer: `{ button }`, `{ text }` or a picture |
| `GET`, `POST /api/funnel/posts` | the finished posts and accounts; post now or at a time |
| `GET /api/funnel/posts/<number>` | a preview image |
| `GET`, `POST /api/funnel/login/<linkedin or meta>` | the login's address; what the platform sent back |
| `GET`, `POST /api/funnel/pages` | the Facebook Pages; the chosen one |

Every call needs `Authorization: Bearer <KONTENTGRO_API_SECRET>`. `x-lead-session` carries the session and `x-visitor-address` the visitor's internet address (`src/lib/funnel/api.server.js`). There is no second bot: `src/lib/funnel/funnel.server.js` hands every answer to `handleMessage`.

A website lead has `web:` and a code made from the email address in `brands.wa_id`, so one email address gets one trial. The WhatsApp client never sends to such a lead; what the bot says goes to the page. `src/lib/funnel/exists.server.js` refuses temporary mailboxes, email domains that take no mail and websites that do not exist. It asks `dns.google`, which gets only the domain name. Still, nobody proves that an email address is theirs, so a used address works only in the browser that started with it.

Every trial costs AI money, so one internet address can start 2 a day and the whole website 50 (`WEB_LEADS_PER_DAY`).

## Posting from the chat

Every post arrives with its full text and the buttons [Post now] and [Schedule]. `src/lib/bot/posting.server.js` answers them. A button carries everything it needs in its id (`post:at:2:Asia/Kolkata:1798108200`), so nothing is kept between two taps, and every tap is checked against the database again. The website is needed only to log in: the bot sends a [Connect LinkedIn] link, and after the login it writes in the chat which account is connected and shows the tapped post again with its buttons. When a post is out or has a time, `sendNext` brings the next one, until every post is live or scheduled. The page opens WhatsApp by itself after 2 seconds. Some phones ask first, so it also has a button.

`src/lib/launch/chat-times.js` holds the days and times to choose from. The time zone comes from the country code of the lead's number. A country with several zones is asked once, and the answer is saved with the post (`time_zone` in `posts_json`). For a country that is not in the list, the lead chooses the time on the posting page.

## The posting page

The word "link" on WhatsApp gives a link to `/launch`, where the lead can do the same and choose any time. A link works once, for 15 minutes. With `&connect=LinkedIn` it goes straight to that login. The Continue button swaps it for a signed cookie that lasts until the trial ends, 7 days after the lead's first message. Every page and route gets its lead from that cookie only (`src/lib/launch/session.server.js`).

`src/lib/launch/schedule.js` holds the rules for posting times. `src/lib/publish/publish.server.js` sends due posts. It marks a post as `publishing` first, and only the run whose save succeeds sends it. When the platform's answer is lost, or the server stops halfway, the post becomes `needs_check` and is never sent again, because it may already be live. Look at the lead's profile and the log then.

`src/lib/publish/platforms.server.js` says how each platform posts. Facebook and Instagram share one login (`src/lib/meta/`), which asks only for the platforms the lead chose. With several Facebook Pages the lead chooses one on `/launch/pages`. Facebook gets the image with the post. Instagram fetches it itself, so it gets a signed link to a JPEG that ends after an hour (`/media/...`).

The page must work on old phones: `browserslist` in `package.json` includes Safari 15 (iPhone 7), and Post now is a plain form that works without the page's script.

To try a real login locally, set `PUBLIC_BASE_URL=http://localhost:3000` and add `http://localhost:3000/api/linkedin/callback` to the LinkedIn app, and `http://localhost:3000/api/meta/callback` to the Meta app. Posting to Instagram needs a public https address, for example a tunnel. Until Meta's App Review is done, only people with a role in the Meta app can connect.

## For the team

- **Notion:** `src/lib/crm/notion.server.js` keeps one row for each lead, from the first message on. When Notion is down, the changes wait for the next cron call. Edits the team makes in the columns this app fills are overwritten. A row the team deletes stays deleted.
- **Ad tracking:** `src/lib/ads/ad-events.server.js` tells Meta how far leads from its ads got. It is off until `CAPI_DATASET_ID` and `WHATSAPP_BUSINESS_ACCOUNT_ID` are filled in.
- **Cleanup:** after 7 days, the posts and files of leads who scheduled nothing are deleted. The lead's own row stays, so the trial cannot be used twice. `npm run cleanup` lists them and deletes nothing. The cron deletes only when `CLEANUP_ENABLED=true`.

## Links for each way in

`npm run entry-link` prints the WhatsApp link for the landing page, demo and other gates. Add a gate in `src/lib/entry/entry-sources.js`.
