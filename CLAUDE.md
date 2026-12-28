# Repository guide

Two independent projects live here:

1. **Selenium/TestNG suite** (`src/`, `pom.xml`) — the original Insider QA test project. Leave it untouched unless asked.
2. **Tower Clash** (`tower-clash/`) — a Tower War–style browser RTS built by an autonomous agent team.

## Cinal Game Office (all games)
- The studio that builds every game of the stakeholder; Tower Clash is one of them. Games, shared team, task order and decisions: `docs/office/studio.json`; 3D page https://claude.ai/artifact/1Fe8AZdvP88p83sUi6a9Sd, moved on 2026-12-28 to the private repository `pervincinal/cinal-game-office`, whose own daily task refreshes it; this sprint supplies the Tower Clash data and never publishes that page (daily-sprint §4.5a).
- `devils-advocate` decides the order of tasks and whether a new agent is needed. A new game follows `.claude/skills/new-game/SKILL.md`.

## Tower Clash quick facts
- Docs: `docs/GDD.md` (rules), `docs/PLAN.md` (milestones), `docs/BACKLOG.md` (work), `docs/TEAM.md` (roles), `docs/research/`.
- Team roles: `.claude/agents/*.md` (producer, devils-advocate, game-designer, gameplay-engineer, frontend-engineer, ai-engineer, level-designer, qa-engineer, tech-artist, mobile-engineer, publisher, monetization-designer). Procedures: `.claude/skills/{devils-advocate,new-game,daily-sprint,daily-report,game-conventions,level-authoring,playtest}`. Third-party game-dev skills (installed 2026-10-29, sources and licenses in `.claude/skills/THIRD_PARTY.md`): engine-neutral practice `level-design`, `game-feel`, `game-ui-ux`, `game-ai`, `performance-optimization`, `audio-design`, `save-systems`, `input-systems`, `camera-systems`, `tower-defense`; review rubrics `gstack-{balance-review,player-experience,game-ux-review,feel-pass,playtest,game-qa,build-playability-review}` (write their output to `docs/reviews/`).
- Daily reports for the stakeholder (Azerbaijani): `reports/YYYY-MM-DD.md`. The stakeholder's team view ("Tower Clash Ofisi", https://claude.ai/artifact/EyscHjSMPLm1J2R94ozuV8) is rendered from `docs/office/office.json` by `node docs/office/build.mjs` and republished at the end of every sprint (daily-sprint skill §4.5). The Producer picks each agent's model (fable / opus / sonnet / haiku) per the daily-sprint skill §2.
- Working branch: `claude/tower-war-game-plan-weqwpb`. Never push elsewhere.
- Before committing game code: `cd tower-clash && npm run check` (and `npm run playtest` when sim/levels/AI changed).
- Commit prefix by area: `sim:`, `ai:`, `render:`, `ui:`, `levels:`, `qa:`, `docs:`, `chore:`.
