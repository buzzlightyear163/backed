// POST /api/add  { ca, wallet, pct, message?, signature? }
// Puts a coin on the board. A signature from the declared wallet marks it "confirmed by project".
import { isAddr, verifySig, confirmMessage, audit, getMint, readJSON, writeJSON, listPaths, coinRecord, ledgerRecord, hasStore, send } from "./_lib.js";

const MAX_COINS = 300;

export default async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "post only." });
  if (!hasStore()) return send(res, 503, { error: "the board isn't connected yet. audits still work." });
  let b = req.body || {}; if (typeof b === "string") try { b = JSON.parse(b); } catch { b = {}; }
  const { ca, wallet, signature, message } = b, pct = Math.round(Number(b.pct));
  if (!isAddr(ca) || !isAddr(wallet) || ca === wallet) return send(res, 400, { error: "paste a valid coin address and its fee wallet." });
  if (!(pct >= 1 && pct <= 100)) return send(res, 400, { error: "the promise is a share of fees between 1 and 100%." });
  let confirmed = false;
  if (signature) {
    const ts = Number(String(message || "").match(/ts: (\d+)/)?.[1] || 0);
    const fresh = Math.abs(Date.now() / 1000 - ts) < 900;
    if (!fresh || message !== confirmMessage(ca, wallet, pct, ts) || !verifySig(message, signature, wallet))
      return send(res, 400, { error: "that signature doesn't match the wallet on the ledger." });
    confirmed = true;
  }
  try {
    const existing = await readJSON(`coins/${ca}.json`).catch(() => null);
    if (existing) {
      if (existing.confirmed && !confirmed) return send(res, 409, { error: "already on the board, confirmed by the project.", coin: existing });
      if (!confirmed) return send(res, 409, { error: "already on the board. the project can replace it by signing with its wallet.", coin: existing });
    } else if ((await listPaths("coins/")).length >= MAX_COINS) return send(res, 429, { error: "the board is full for now." });
    if (!(await getMint(ca))) return send(res, 400, { error: "that coin isn't on-chain yet, or the address isn't a token mint." });
    const prev = existing && existing.wallet === wallet ? await readJSON(`ledger/${ca}.json`).catch(() => null) : null;
    const a = await audit({ ca, wallet, prev });
    const now = Math.floor(Date.now() / 1000);
    const rec = coinRecord({ ca, wallet, promise: { pct }, confirmed, confirmedAt: confirmed ? now : null, addedAt: existing?.addedAt || now }, a);
    await writeJSON(`ledger/${ca}.json`, ledgerRecord(a));
    await writeJSON(`coins/${ca}.json`, rec);
    send(res, 200, { ok: true, coin: rec, entries: a.entries });
  } catch (e) {
    if (/Vercel Blob/i.test(e?.message || "")) return send(res, 503, { error: "the board can't take new coins right now. audits still work." });
    send(res, e.code || 502, { error: e.code ? e.message : "the chain didn't answer in time. try again in a minute." });
  }
}
