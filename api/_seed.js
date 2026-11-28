// Coins BACKED puts on the board itself: real projects with a public wallet that swaps into the coin on-chain.
// Each one was checked against a live audit before it was added here.
export const SEEDS = [
  // Raydium: 12% of trading fees buy back RAY (docs.raydium.io/ray/ray-buybacks). This is the AMM v4 fee-collection
  // address, which swaps the fees into RAY and forwards it to the holding wallet DdHDoz94o2WJmD9myRobHCwtx1bESpHTd4SSPe6VEZaz.
  { ca: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", wallet: "PNLCQcVCD26aC7ZWgRyr5ptfaR7bBrWdTFgRWwu2tvF", pct: 12 },
];
