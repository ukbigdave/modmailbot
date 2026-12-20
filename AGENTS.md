# modmailbot contributor guide

The [README](README.md) links to setup and operator documentation. Regenerate `docs/plugin-api.md` with `npm run generate-plugin-api-docs` after changing its API source or template.

## Branches and reviews

- For a new change, branch from the current `master`. Use a type and a short description of the work, such as `fix/handle-expired-invites`. If your tool requires its own prefix, keep the task in the name, for example `claude/fix-expired-invites`. Continue an existing PR on its head branch.
- As author, run the relevant checks and open a PR to `master`. Describe the change and the results. Follow the Codex review of the current head. If one has not started, post `@codex review` on the PR. When acting only as reviewer, report findings on the existing PR.
- While the session is active, read the review summary, inline threads and CI results. Fix actionable findings on the same branch, explain any remaining disagreements, rerun checks and request review after each push. Verify the reviewed commit SHA. If review is unavailable or two rounds of fixes leave an issue unresolved, send the owner the PR link and explain what needs a decision.
- Merge through the PR once checks pass and the owner approves the reviewed head. If the owner authored the PR, they can merge it or explicitly authorize that commit subject to repository protections. A new commit needs fresh review and approval.

## Branches in this fork

`master` follows the upstream [Dragory/modmailbot](https://github.com/Dragory/modmailbot). The owner's customisations live on separate branches. Check which checkout runs each one before rebasing, merging or deleting them.

- `claude/modmail-discord-login`: the deployed PoGo build. It contains `custom-clean` plus Discord staff login for the log and attachment pages (`src/modules/logLogin.js`, [docs/pogo-modmail.md](https://github.com/ukbigdave/modmailbot/blob/claude/modmail-discord-login/docs/pogo-modmail.md) on that branch).
- `custom-clean`: the earlier customisation set (custom plugins, PM2 config, staff log restrictions). Every commit is also on `claude/modmail-discord-login`.
- `server-recovered`: a capture of a running server's state from April 2026, on a separate line of history. Keep it until every deployment has been mapped to a branch.

New customisations branch from the deployment branch they target, not from `master`.
