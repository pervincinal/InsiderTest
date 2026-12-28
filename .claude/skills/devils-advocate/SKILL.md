---
name: devils-advocate
description: Decide task order across all Cinal Game Office games and whether a new agent is needed, by arguing against the current plan. Use at the start of a sprint, when a game is added, or when a new role is proposed.
---
# Devil's Advocate review

Input: `docs/office/studio.json` (games, studio team, last order and decisions), each game's backlog (Tower Clash: `docs/BACKLOG.md`; others: the `backlog` in `studio.json` or the file it names), the newest file in `reports/`, `docs/TEAM.md`.

## 1. Challenge the plan
For each open task that could be done next, answer in one line each:
- What breaks, and for whom, if this is **not** done this week? "Nothing" sends it down.
- What evidence says it is needed? A guess sends it down, or turns it into a check.
- Is it blocked (stakeholder, account, device, another task)? A blocked task never takes a work slot; its unblocking step goes to its owner.
- Is there a smaller version that answers the same question?
- Are we doing it because it is easy, while something riskier waits?

## 2. Put tasks in order
Sort by the first rule that separates two tasks:
1. A red check, data loss, or work that exists in only one place.
2. What the stakeholder asked for.
3. What unblocks a release or other tasks.
4. What finishes a game already near release, before starting something new.
5. Risk removed per day of work.
Compare all games in one list, not game by game. Name what is stopped or dropped, not only what is added. If nothing is worth doing, say "quiet day": idle agents are cheaper than invented work.

## 3. Is a new agent needed?
The default answer is no. Hire only when all are true:
- at least two real open tasks need the skill, or one task that blocks a release;
- no current role can own it, even with a skill file added to that role;
- the work repeats: it will exist after this sprint;
- the new role's directories do not overlap another owner's.
At most one hire per sprint. If a role has had no task for 30 days on any game, say whether to lend it to another game or rest it; never delete its file.
For a hire give: `id` (kebab-case), Azerbaijani name and role, what it does, owned paths, games, model, first task and its acceptance test.

## 4. Output
Return only this JSON (texts for the stakeholder in plain Azerbaijani, short, one idea each):
```json
{"order":[{"game":"tower-clash","id":"QA-35","t":"what","why":"why now","own":["qa-engineer"]}],
 "stop":[{"game":"tower-clash","id":"X","why":"why not now"}],
 "hire":null,
 "assign":{"qa-engineer":["tower-clash","heyvanlarin-sesi"]},
 "decisions":[{"kind":"order|hire|no-hire|stop","t":"the decision","why":"the reason with evidence"}],
 "unchecked":["what could not be verified"]}
```
`order` has at most 8 tasks. `assign` lists only roles whose games change.

## 5. The Producer records it
In `docs/office/studio.json`: replace `order`; put today's `decisions` first, each with `date` (keep the newest 12); merge `assign`. For a hire: create `.claude/agents/<id>.md` in the format of the other roles, add a row to `docs/TEAM.md`, add the person to `studio.json` `team` (a desk appears by itself). Then work strictly in `order`; if a new fact changes it mid-day, ask for one new review instead of reordering.
