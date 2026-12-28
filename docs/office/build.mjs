// Renders docs/office/office.json into docs/office/tower-clash-ofisi.html (the "Tower Clash Ofisi" artifact).
// Usage: node docs/office/build.mjs   — then the Producer publishes the HTML with the Artifact tool
// to https://claude.ai/artifact/EyscHjSMPLm1J2R94ozuV8 (pass `url`; the file path alone would make a new artifact).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(readFileSync(join(dir, 'office.json'), 'utf8'));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const board = `<h2>${esc(data.board.title)}</h2>\n` + data.board.stats.map((x) => `      <div class="stat"><b>${esc(x.b)}</b><span>${esc(x.s)}</span></div>`).join('\n');
const json = (v) => JSON.stringify(v).replace(/<\/script/gi, '<\\/script');
let html = readFileSync(join(dir, 'template.html'), 'utf8');
for (const [token, value] of [['__BOARD__', board], ['__FOOTER__', data.board.footer], ['__TEAM__', json(data.team)], ['__BACKLOG__', json(data.backlog)]]) {
  if (!html.includes(token)) throw new Error(`template token ${token} missing`);
  html = html.replace(token, () => value);
}
const out = join(dir, 'tower-clash-ofisi.html');
writeFileSync(out, html);
console.log(`office: ${out} (${(html.length / 1024).toFixed(1)} kB, ${data.team.length} desks, ${data.backlog.reduce((n, g) => n + g.items.length, 0)} backlog items)`);

// ---- Cinal Game Office: the 3D page for every game (docs/office/studio.json + each game's file) ----
// Output docs/office/cinal-game-office.html, one self-contained file, published to
// https://claude.ai/artifact/1Fe8AZdvP88p83sUi6a9Sd (daily-sprint skill §4.5).
const studio = JSON.parse(readFileSync(join(dir, 'studio.json'), 'utf8'));
const fail = (m) => { throw new Error(`studio.json: ${m}`); };
const games = studio.games.map((g) => {
  if (!g.file) return g;
  const d = JSON.parse(readFileSync(join(dir, g.file), 'utf8'));
  return { ...g, updated: d.board.title.replace(/^Lövhə · /, ''), stats: d.board.stats, backlog: d.backlog, team: d.team };
});
const team = new Map();
for (const p of studio.team) team.set(p.id, p);
for (const g of games) for (const p of g.team ?? []) if (!team.has(p.id)) team.set(p.id, { ...p, games: [g.id] });
for (const [id, list] of Object.entries(studio.assign)) team.has(id) ? (team.get(id).games = list) : fail(`assign: unknown role ${id}`);
const gameIds = new Set(games.map((g) => g.id));
for (const p of team.values()) for (const g of p.games) if (!gameIds.has(g)) fail(`${p.id}: unknown game ${g}`);
for (const o of [...studio.order, ...games.flatMap((g) => g.backlog.flatMap((b) => b.items))]) for (const id of o.own) if (!team.has(id)) fail(`${o.id}: unknown owner ${id}`);
for (const o of studio.order) if (!gameIds.has(o.game)) fail(`order ${o.id}: unknown game ${o.game}`);
const lead = ['producer', 'devils-advocate'];
const people = [...team.values()].sort((a, b) => (lead.indexOf(a.id) + 1 || 9) - (lead.indexOf(b.id) + 1 || 9));
const page = { when: studio.when ?? games[0].updated, games: games.map(({ team: _, ...g }) => g), team: people, order: studio.order, decisions: studio.decisions };
let office = readFileSync(join(dir, 'studio/template.html'), 'utf8').replaceAll('__NAME__', () => esc(studio.name));
office = office.replace('__DATA__', () => JSON.stringify(page).replace(/</g, '\\u003c')).replace('__SCRIPT__', () => readFileSync(join(dir, 'studio/office3d.js'), 'utf8'));
writeFileSync(join(dir, 'cinal-game-office.html'), office);
console.log(`studio: cinal-game-office.html (${(office.length / 1024).toFixed(1)} kB, ${games.length} games, ${people.length} desks, ${studio.order.length} ordered tasks)`);
