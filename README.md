# BACKED — show me the buyback.

Proves on-chain whether a coin actually buys back its token. Add a coin, its fee wallet and what it promised;
BACKED reads every fee in, buyback, burn and sell from the chain, prices it with DexScreener and puts it on a public board.

## What's in here
- `index.html` — the whole site (one file). `og.png` / `fav.png` — share image and favicon.
- `api/audit.js` — reads a wallet's latest transactions and returns its ledger.
- `api/add.js` — puts a coin on the board (a signature from the fee wallet marks it "confirmed by project").
- `api/board.js` — the board; refreshes up to two stale coins per visit.
- `grafik/` — pfp, banner and launch image for X.

## Fill in at launch (top of the script in index.html, `CONFIG`)
- `ca` — the $BACKED mint
- `feeWallet` — the wallet $BACKED's creator fees land in
- `x` — the X profile link

Then audit $BACKED on the site, press "put it on the board" and "sign as the project" with the fee wallet. $BACKED is row one.

## Deploy
GitHub → Vercel, Framework "Other", no build command. The `api/` folder becomes serverless functions automatically.

Storage for the board: a Vercel Blob store (private) connected to the project (adds `BLOB_READ_WRITE_TOKEN`).
Without it the site still works; audits run, the board shows a labeled preview.

Optional, faster reads: add `HELIUS_API_KEY` (free key from helius.dev) as an environment variable in Vercel.
Without it the site uses public Solana RPC.

## Check after deploy
- Fonts load (JetBrains Mono) and the X preview shows og.png.
- `/api/board` answers `{"store":true,...}`.
- Audit a real coin + wallet: ledger lines with tx links show up, gaps in red.
