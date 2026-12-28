---
name: new-game
description: Add a new game to Cinal Game Office in the studio format - folder, rules document, backlog, checks, office entry, first Devil's Advocate review. Use when the stakeholder says to start or add a game (yeni oyun).
---
# Add a game to Cinal Game Office

Only the stakeholder starts a game. Every game has the same shape, so any agent can work on any game.

1. **Place.** One directory at the repo root named by the game's id (`kebab-case`), or its own repository. It must be in git with a remote before feature work: work in one place only is the first risk to remove.
2. **Files.** `<game>/README.md` (how to run, build, check), `<game>/docs/GDD.md` (audience, rules, what is out), `<game>/docs/BACKLOG.md` (Next / Bugs / Done / Icebox, every task with an owner role and an acceptance test). Tower Clash keeps its docs in the root `docs/`.
3. **One check command** that lints, tests and builds, named in the README and run by CI on every push to that directory.
4. **Original games only:** own name, characters, art, sounds and levels; record the licence of every outside asset.
5. **Children's games:** no tracking, no ads, a parent gate before any purchase or outside link.
6. **Office entry** in `docs/office/studio.json` → `games`: `id`, `name`, `color`, `model` (`castle`, `animals` or `cube` for the table model), `stage`, `updated`, `stats`, `backlog` (same shape as `office.json`). The repository is public: no personal, account or contact details there.
7. **Staffing and order:** run the `devils-advocate` review. Existing roles take the game first (`assign`); a new agent only if that review says so.
8. `node docs/office/build.mjs`, publish the office page (daily-sprint §4.5), commit `docs: add <game> to the office`.
