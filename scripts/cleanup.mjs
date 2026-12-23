// Shows whose posts and files the cleanup would delete. It deletes nothing: the cron does, once CLEANUP_ENABLED=true.
const { findUnused } = await import('@/lib/cleanup/cleanup.server');

const LIMIT = 1000;
const leads = await findUnused(LIMIT);
for (const { id, created_at: created } of leads) console.info(`${id}  first message ${created.toISOString().slice(0, 10)}`);
console.info(`${leads.length}${leads.length === LIMIT ? ' or more' : ''} leads never scheduled a post in their 7 days. Nothing was deleted.`);
process.exit(0); // The database connections would keep it open.
