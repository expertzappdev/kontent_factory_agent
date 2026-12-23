# Rules for AI agents

- Never run `git push`. Commit only when the user asks.
- The plan named in `README.md` is the only source of truth. Update it instead of adding new plan files.
- Work on one phase at a time. Start the next phase only after `npm run gate -- <phase>` passes and the user agrees.
- Add a file, package or option only when the current phase uses it. New packages need the user's approval.
- Database changes need the user's approval. SQL must run on MySQL 8 and MariaDB. Always use query parameters.
- Code under `src/core/` will be copied from KontentGro. Do not edit its prompts here; change them in KontentGro and copy again.
- Never log tokens or full phone numbers. Never commit `.env` files.
- Tests must not touch a real database or call a real provider.
