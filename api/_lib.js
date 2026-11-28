// BACKED: shared server code. Reads a wallet's transactions from Solana RPC, turns them into ledger entries,
// prices them with DexScreener and keeps the board in Vercel Blob (private store).
import crypto from "node:crypto";

export const WSOL = "So11111111111111111111111111111111111111112";
export const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const INCINERATOR = "1nc1nerator11111111111111111111111111111111";
// programs whose SOL payouts count as creator/platform fee claims (anything else is "sol in")
const FEE_PROGRAMS = {
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P": "pump.fun",
  "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA": "pumpswap",
  "pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ": "pump fees",
  "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj": "launchlab",
  "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C": "raydium cpmm",
  "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN": "meteora dbc",
  "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG": "meteora damm",
};

// ---------- base58 ----------
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function b58decode(s) {
  let n = 0n; for (const c of s) { const i = B58.indexOf(c); if (i < 0) return null; n = n * 58n + BigInt(i); }
  const out = []; while (n > 0n) { out.unshift(Number(n % 256n)); n /= 256n; }
  for (const c of s) { if (c === "1") out.unshift(0); else break; }
  return Uint8Array.from(out);
}
export const isAddr = s => typeof s === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) && b58decode(s)?.length === 32;

// ed25519 check of a wallet's signMessage signature (no dependencies)
export function verifySig(message, sigB58, walletB58) {
  try {
    const pub = b58decode(walletB58), sig = b58decode(sigB58);
    if (!pub || pub.length !== 32 || !sig || sig.length !== 64) return false;
    const key = crypto.createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(pub)]), format: "der", type: "spki" });
    return crypto.verify(null, Buffer.from(message, "utf8"), key, Buffer.from(sig));
  } catch { return false; }
}
export const confirmMessage = (ca, wallet, pct, ts) => `BACKED · confirm\ncoin: ${ca}\nwallet: ${wallet}\npromise: ${pct}% of fees back into the coin\nts: ${ts}`;

// ---------- RPC ----------
// history calls (signatures, old transactions) go to the official RPC first: some free RPCs only keep a short window
const HISTORY = new Set(["getSignaturesForAddress", "getTransaction"]);
// Helius: a full RPC url or just the key, under any of these names
function heliusUrl() {
  const v = (process.env.HELIUS_RPC_URL || process.env.HELIUS_API_KEY || process.env.Backed || process.env.BACKED || "").trim();
  return !v ? null : /^https?:\/\//.test(v) ? v : `https://mainnet.helius-rpc.com/?api-key=${v}`;
}
export const rpcSource = () => (heliusUrl() ? "helius" : "public");
function rpcUrls(method) {
  const u = [], h = heliusUrl();
  if (h) u.push(h);
  if (HISTORY.has(method)) u.push("https://api.mainnet-beta.solana.com", "https://solana-rpc.publicnode.com");
  else u.push("https://solana-rpc.publicnode.com", "https://api.mainnet-beta.solana.com");
  return u;
}
async function post(url, body, ms = 15000) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error("rpc http " + r.status);
  return r.json();
}
export async function rpc(method, params) {
  let last;
  for (const url of rpcUrls(method)) {
    try { const j = await post(url, { jsonrpc: "2.0", id: 1, method, params }); if (j.error) throw new Error(j.error.message); return j.result; }
    catch (e) { last = e; }
  }
  throw last;
}
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); })); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
// many calls of one method: small JSON-RPC batches first, then whatever failed one by one at a gentle pace
// (free RPC plans allow ~10 requests a second and count every call inside a batch), then the next endpoint
export async function rpcMany(method, list, { chunk = 10, budgetMs = 40000 } = {}) {
  const t0 = Date.now(), done = new Map(), left = () => Date.now() - t0 < budgetMs;
  for (const url of rpcUrls(method)) {
    let todo = list.map((_, i) => i).filter(i => !done.has(i));
    if (!todo.length || !left()) break;
    for (let s = 0; s < todo.length && left(); s += chunk) {
      const part = todo.slice(s, s + chunk).map(i => ({ jsonrpc: "2.0", id: i, method, params: list[i] }));
      let j = null; try { j = await post(url, part, 20000); } catch {}
      if (Array.isArray(j)) for (const r of j) if (r && !r.error && r.result != null) done.set(r.id, r.result);
      await sleep(250);
    }
    todo = todo.filter(i => !done.has(i));
    await pool(todo, 2, async i => {
      if (!left()) return;
      try { const r = await post(url, { jsonrpc: "2.0", id: i, method, params: list[i] }, 10000); if (!r.error && r.result != null) done.set(i, r.result); } catch {}
      await sleep(150);
    });
  }
  return list.map((_, i) => done.get(i));
}

export async function getMint(ca) {
  const r = await rpc("getAccountInfo", [ca, { encoding: "jsonParsed" }]);
  const p = r?.value?.data?.parsed;
  if (!p || p.type !== "mint") return null;
  return { decimals: p.info.decimals, supply: Number(p.info.supply) / 10 ** p.info.decimals, program: r.value.owner };
}

// ---------- one transaction -> ledger entries ----------
export function classify(tx, wallet, ca) {
  if (!tx || !tx.meta || tx.meta.err) return [];
  const msg = tx.transaction.message, meta = tx.meta;
  const keys = msg.accountKeys.map(k => (typeof k === "string" ? k : k.pubkey));
  const signers = msg.accountKeys.filter(k => typeof k === "object" && k.signer).map(k => k.pubkey);
  const i = keys.indexOf(wallet);
  const pre = meta.preTokenBalances || [], postB = meta.postTokenBalances || [];
  const held = (bal, mint, owner) => bal.filter(b => b.mint === mint && b.owner === owner).reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n);
  const delta = (mint, owner) => held(postB, mint, owner) - held(pre, mint, owner);
  const decB = [...postB, ...pre].find(b => b.mint === ca), dec = decB ? decB.uiTokenAmount.decimals : 0;
  let sol = i >= 0 ? (meta.postBalances[i] - meta.preBalances[i]) / 1e9 : 0;
  if (i === 0) sol += (meta.fee || 0) / 1e9;                       // ignore the network fee the wallet paid
  sol += Number(delta(WSOL, wallet)) / 1e9;
  const usdc = Number(delta(USDC, wallet)) / 1e6;
  const ins = [...msg.instructions, ...(meta.innerInstructions || []).flatMap(x => x.instructions)];
  let burn = 0n;
  for (const x of ins) {
    const p = x.parsed;
    if (!p || typeof p !== "object" || !/^spl-token/.test(x.program || "")) continue;
    if ((p.type === "burn" || p.type === "burnChecked") && p.info?.mint === ca) {
      const auth = p.info.authority || p.info.multisigAuthority;
      if (auth === wallet || signers.includes(wallet)) burn += BigInt(p.info.amount ?? p.info.tokenAmount?.amount ?? 0);
    }
  }
  const inc = delta(ca, INCINERATOR); if (inc > 0n && signers.includes(wallet)) burn += inc;
  const net = delta(ca, wallet) + burn;                            // what the wallet gained, burns added back
  const ui = raw => Number(raw) / 10 ** dec;
  const via = [...new Set(ins.map(x => x.programId))].map(p => FEE_PROGRAMS[p]).find(Boolean) || "";
  const out = [];
  if (net > 0n && (sol < -0.0005 || usdc < -0.01)) out.push({ k: "buyback", sol: sol < 0 ? -sol : 0, usdc: usdc < 0 ? -usdc : 0, tokens: ui(net) });
  else if (net < 0n && (sol > 0.0005 || usdc > 0.01)) out.push({ k: "sold", sol: Math.max(sol, 0), usdc: Math.max(usdc, 0), tokens: ui(-net) });
  else if (net === 0n && sol > 0.001) out.push({ k: via ? "fees" : "in", sol, via });
  else if (net < 0n) out.push({ k: "out", tokens: ui(-net) });
  if (burn > 0n) out.push({ k: "burn", tokens: ui(burn) });
  const sig = tx.transaction.signatures[0], t = tx.blockTime || 0;
  return out.map(e => ({ ...e, sig, t }));
}

// ---------- entries -> numbers on the board ----------
export function summarize(entries, solUsd, now = Math.floor(Date.now() / 1000)) {
  const asSol = e => (e.sol || 0) + (e.usdc && solUsd ? e.usdc / solUsd : 0);
  const buys = entries.filter(e => e.k === "buyback");
  const back = (since = 0) => buys.filter(e => e.t >= since).reduce((s, e) => s + asSol(e), 0);
  const solIn = entries.filter(e => e.k === "fees" || e.k === "in").reduce((s, e) => s + e.sol, 0);
  const solBack = back();
  return {
    b24: back(now - 86400), b7: back(now - 7 * 86400), solIn, solBack,
    share: solIn > 0 ? Math.min(999, (solBack / solIn) * 100) : null,
    lastBuy: buys.length ? Math.max(...buys.map(e => e.t)) : null, buys: buys.length,
    burned: entries.filter(e => e.k === "burn").reduce((s, e) => s + e.tokens, 0),
    soldSol: entries.filter(e => e.k === "sold").reduce((s, e) => s + asSol(e), 0),
    sells: entries.filter(e => e.k === "sold").length,
  };
}

// ---------- DexScreener ----------
async function dexPairs(addr) {
  const r = await fetch(`https://api.dexscreener.com/tokens/v1/solana/${addr}`, { signal: AbortSignal.timeout(8000) });
  const a = await r.json(); return Array.isArray(a) ? a : [];
}
const byLiq = (x, y) => (y.liquidity?.usd || 0) - (x.liquidity?.usd || 0);
export async function market(ca) {
  let solUsd = null, m = {};
  try {
    const p = (await dexPairs(ca)).filter(x => x.baseToken?.address === ca).sort(byLiq)[0];
    if (p) {
      m = { symbol: p.baseToken.symbol, name: p.baseToken.name, priceUsd: +p.priceUsd || null, mcap: p.marketCap || p.fdv || null, image: p.info?.imageUrl || null, url: p.url, dex: p.dexId };
      if (p.quoteToken?.address === WSOL && +p.priceNative > 0) solUsd = +p.priceUsd / +p.priceNative;
    }
  } catch {}
  if (!solUsd) try { const s = (await dexPairs(WSOL)).filter(x => x.baseToken?.address === WSOL && /USD/.test(x.quoteToken?.symbol || "")).sort(byLiq)[0]; solUsd = +s.priceUsd || null; } catch {}
  return { ...m, solUsd };
}

// ---------- the audit: new transactions since last time, merged into the ledger ----------
export async function audit({ ca, wallet, prev = null, limit = 150 }) {
  const mint = prev?.mint || (await getMint(ca));
  if (!mint) throw Object.assign(new Error("that coin isn't on-chain yet, or the address isn't a token mint"), { code: 400 });
  const sigs = await rpc("getSignaturesForAddress", [wallet, { limit, ...(prev?.lastSig ? { until: prev.lastSig } : {}) }]);
  const ok = sigs.filter(s => !s.err);
  const txs = await rpcMany("getTransaction", ok.map(s => [s.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]));
  const missing = txs.filter(t => t == null).length;
  const seen = new Set(), entries = [];
  for (const e of [...txs.flatMap(t => classify(t, wallet, ca)), ...(prev?.entries || [])]) {
    const id = e.sig + e.k; if (!seen.has(id)) { seen.add(id); entries.push(e); }
  }
  entries.sort((a, b) => b.t - a.t);
  const times = sigs.map(s => s.blockTime).filter(Boolean);
  const since = Math.min(prev?.since ?? Infinity, ...(times.length ? times : [Infinity]));
  const mk = await market(ca);
  return {
    mint, entries: entries.slice(0, 400), market: mk,
    lastSig: missing ? prev?.lastSig || null : sigs[0]?.signature || prev?.lastSig || null,
    scanned: (prev?.scanned || 0) + ok.length - missing, missing,
    since: Number.isFinite(since) ? since : null,
    complete: prev ? !!prev.complete : sigs.length < limit,
    auditedAt: Math.floor(Date.now() / 1000),
    summary: summarize(entries, mk.solUsd),
  };
}

// ---------- storage (Vercel Blob, private) ----------
export const hasStore = () => !!process.env.BLOB_READ_WRITE_TOKEN;
let blobMod; const blob = async () => (blobMod ||= await import("@vercel/blob"));
export async function readJSON(path) {
  if (!hasStore()) return null;
  const { get } = await blob();
  const r = await get(path, { access: "private", useCache: false });
  if (!r || r.statusCode !== 200) return null;
  return JSON.parse(await new Response(r.stream).text());
}
export async function writeJSON(path, data) {
  if (!hasStore()) return false;
  const { put } = await blob();
  await put(path, JSON.stringify(data), { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: "application/json" });
  return true;
}
export async function listPaths(prefix) {
  if (!hasStore()) return [];
  const { list } = await blob(); const out = []; let cursor;
  do { const r = await list({ prefix, cursor, limit: 1000 }); out.push(...r.blobs.map(b => b.pathname)); cursor = r.hasMore ? r.cursor : null; } while (cursor);
  return out;
}
export async function readMany(paths, n = 8) { const out = []; await pool(paths, n, async p => { try { const j = await readJSON(p); if (j) out.push(j); } catch {} }); return out; }

// the public part of a coin record + its ledger
export function coinRecord(base, a) {
  return {
    ca: base.ca, wallet: base.wallet, promise: base.promise, confirmed: !!base.confirmed, seeded: !!base.seeded, confirmedAt: base.confirmedAt || null, addedAt: base.addedAt,
    market: a.market, mint: a.mint, summary: a.summary, recent: a.entries.slice(0, 8),
    scanned: a.scanned, since: a.since, complete: a.complete, auditedAt: a.auditedAt,
  };
}
export const ledgerRecord = a => ({ entries: a.entries, lastSig: a.lastSig, scanned: a.scanned, since: a.since, complete: a.complete, mint: a.mint });

export function send(res, code, body, cache = "no-store") {
  res.setHeader("Cache-Control", cache);
  res.status(code).json(body);
}
