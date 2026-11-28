// GET /api/audit?ca=<mint>&wallet=<fee or treasury wallet>
// Reads the wallet's latest transactions and returns its ledger. Coins on the board are updated in place.
import { isAddr, audit, readJSON, writeJSON, coinRecord, ledgerRecord, send, rpcSource } from "./_lib.js";

const memo = new Map(); // short cache for coins that aren't on the board

export default async function handler(req, res) {
  const { ca, wallet } = req.query || {};
  if (!isAddr(ca) || !isAddr(wallet)) return send(res, 400, { error: "paste a valid coin address and wallet." });
  if (ca === wallet) return send(res, 400, { error: "the wallet is the coin's fee or treasury wallet, not the coin itself." });
  try {
    const coin = await readJSON(`coins/${ca}.json`).catch(() => null);
    const onBoard = !!coin && coin.wallet === wallet;
    const key = ca + wallet, now = Date.now();
    if (!onBoard && memo.has(key) && now - memo.get(key).at < 45000) return send(res, 200, memo.get(key).body);
    const prev = onBoard ? await readJSON(`ledger/${ca}.json`).catch(() => null) : memo.get(key)?.prev || null;
    if (onBoard && prev && coin.auditedAt && now / 1000 - coin.auditedAt < 45) {
      return send(res, 200, { ca, wallet, onBoard, coin, entries: prev.entries, summary: coin.summary, market: coin.market, mint: coin.mint, scanned: coin.scanned, since: coin.since, complete: coin.complete, auditedAt: coin.auditedAt });
    }
    const a = await audit({ ca, wallet, prev });
    let rec = null;
    if (onBoard) { rec = coinRecord(coin, a); await writeJSON(`ledger/${ca}.json`, ledgerRecord(a)); await writeJSON(`coins/${ca}.json`, rec); }
    const body = { ca, wallet, onBoard, coin: rec, entries: a.entries, summary: a.summary, market: a.market, mint: a.mint, scanned: a.scanned, since: a.since, complete: a.complete, missing: a.missing, auditedAt: a.auditedAt, rpc: rpcSource() };
    if (!onBoard) { memo.set(key, { at: now, body, prev: ledgerRecord(a) }); if (memo.size > 200) memo.delete(memo.keys().next().value); }
    send(res, 200, body);
  } catch (e) {
    send(res, e.code || 502, { error: e.code ? e.message : "the chain didn't answer in time. try again in a minute." });
  }
}
