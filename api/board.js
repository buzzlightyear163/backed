// GET /api/board : every coin on the board with its numbers, plus the latest ledger lines across all of them.
// Refreshes up to two stale coins per call, so the board keeps itself current without a cron.
// If the store is missing or paused, the board still shows the seed coins, audited live and cached for a few minutes.
import { hasStore, listPaths, readMany, readJSON, writeJSON, audit, coinRecord, ledgerRecord, send } from "./_lib.js";
import { SEEDS } from "./_seed.js";

const STALE = 600; // seconds
const CACHE = "public, s-maxage=120, stale-while-revalidate=600";
const memo = globalThis.__backedSeedBoard ||= { at: 0, coins: [] };

async function seedBoard() {
  if (memo.coins.length && Date.now() - memo.at < 300000) return memo.coins;
  const out = [], now = Math.floor(Date.now() / 1000);
  for (const s of SEEDS) {
    try { const a = await audit({ ca: s.ca, wallet: s.wallet, limit: 80 }); out.push(coinRecord({ ca: s.ca, wallet: s.wallet, promise: { pct: s.pct }, seeded: true, addedAt: now }, a)); } catch {}
  }
  if (out.length) { memo.at = Date.now(); memo.coins = out; }
  return out.length ? out : memo.coins;
}
const recentOf = coins => coins.flatMap(c => (c.recent || []).map(e => ({ ...e, ca: c.ca, symbol: c.market?.symbol || "" }))).sort((a, b) => b.t - a.t).slice(0, 40);

export default async function handler(req, res) {
  const now = Math.floor(Date.now() / 1000);
  let coins = null;
  if (hasStore()) {
    try {
      coins = await readMany(await listPaths("coins/"));
      const t0 = Date.now();
      // seed coins that aren't on the board yet, one per call
      const seed = SEEDS.find(s => !coins.some(c => c.ca === s.ca));
      if (seed) {
        const a = await audit({ ca: seed.ca, wallet: seed.wallet, limit: 100 });
        const rec = coinRecord({ ca: seed.ca, wallet: seed.wallet, promise: { pct: seed.pct }, seeded: true, addedAt: now }, a);
        await writeJSON(`ledger/${seed.ca}.json`, ledgerRecord(a)); await writeJSON(`coins/${seed.ca}.json`, rec);
        coins.push(rec);
      }
      const stale = coins.filter(c => !c.auditedAt || now - c.auditedAt > STALE).sort((a, b) => (a.auditedAt || 0) - (b.auditedAt || 0)).slice(0, 2);
      for (const c of stale) {
        if (Date.now() - t0 > 20000) break;
        try {
          const prev = await readJSON(`ledger/${c.ca}.json`);
          const a = await audit({ ca: c.ca, wallet: c.wallet, prev, limit: 100 });
          const rec = coinRecord(c, a);
          await writeJSON(`ledger/${c.ca}.json`, ledgerRecord(a)); await writeJSON(`coins/${c.ca}.json`, rec);
          Object.assign(c, rec);
        } catch {}
      }
      return send(res, 200, { store: true, now, coins, recent: recentOf(coins) }, CACHE);
    } catch (e) { console.error("board store unavailable:", e?.message); }
  }
  // no store, or the store is paused: show the seed coins, read live from the chain
  coins = await seedBoard();
  send(res, 200, { store: false, now, coins, recent: recentOf(coins) }, CACHE);
}
