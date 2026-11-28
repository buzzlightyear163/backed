// GET /api/board : every coin on the board with its numbers, plus the latest ledger lines across all of them.
// Refreshes up to two stale coins per call, so the board keeps itself current without a cron.
import { hasStore, listPaths, readMany, readJSON, writeJSON, audit, coinRecord, ledgerRecord, send } from "./_lib.js";
import { SEEDS } from "./_seed.js";

const STALE = 600; // seconds

export default async function handler(req, res) {
  if (!hasStore()) return send(res, 200, { store: false, coins: [], recent: [] });
  try {
    const coins = await readMany(await listPaths("coins/"));
    const now = Math.floor(Date.now() / 1000), t0 = Date.now();
    // seed coins that aren't on the board yet, one per call
    const seed = SEEDS.find(s => !coins.some(c => c.ca === s.ca));
    let seedError = null;
    if (seed) try {
      const a = await audit({ ca: seed.ca, wallet: seed.wallet, limit: 100 });
      const rec = coinRecord({ ca: seed.ca, wallet: seed.wallet, promise: { pct: seed.pct }, seeded: true, addedAt: now }, a);
      await writeJSON(`ledger/${seed.ca}.json`, ledgerRecord(a)); await writeJSON(`coins/${seed.ca}.json`, rec);
      coins.push(rec);
    } catch (e) { console.error("seed failed", seed.ca, e?.message); seedError = String(e?.message || e).slice(0, 160); }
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
    const recent = coins.flatMap(c => (c.recent || []).map(e => ({ ...e, ca: c.ca, symbol: c.market?.symbol || "" }))).sort((a, b) => b.t - a.t).slice(0, 40);
    send(res, 200, { store: true, now, coins, recent, ...(seedError ? { seedError } : {}) }, "public, s-maxage=30, stale-while-revalidate=120");
  } catch (e) {
    send(res, 502, { store: true, error: "the board didn't load. try again in a minute.", coins: [], recent: [] });
  }
}
