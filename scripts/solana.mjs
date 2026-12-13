// Solana mainnet helpers for gas-watch. Public RPC only, no keys, no AI.
// Solana has no gas price. Signal = priority fee actually paid (tx fee - 5000 lamports * signatures),
// summarized as the 90th percentile across a few recent confirmed blocks. Congestion (non-vote TPS) is recorded as context.

export const SOL_RPCS = ["https://api.mainnet-beta.solana.com", "https://solana-rpc.publicnode.com"];

export const SOL_INFRA = {
  "11111111111111111111111111111111": "System Program",
  "ComputeBudget111111111111111111111111111111": "Compute Budget",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA": "SPL Token",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb": "SPL Token-2022",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL": "Associated Token Account",
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr": "Memo",
  "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo": "Memo v1",
  "AddressLookupTab1e1111111111111111111111111": "Address Lookup Table",
  "Vote111111111111111111111111111111111111111": "Vote",
  "Stake11111111111111111111111111111111111111": "Stake",
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s": "Metaplex Token Metadata",
};

// Well-known program IDs. Only used as labels; unknown programs stay as addresses.
export const SOL_KNOWN = {
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P": "pump.fun",
  "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA": "PumpSwap",
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4": "Jupiter v6",
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": "Raydium AMM v4",
  "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK": "Raydium CLMM",
  "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc": "Orca Whirlpool",
  "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo": "Meteora DLMM",
};

async function solRpc(method, params) {
  let lastErr;
  for (const url of SOL_RPCS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "gas-watch/1.0" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      if (!res.ok) throw new Error(url + " HTTP " + res.status);
      const j = await res.json();
      if (j.error) throw new Error(JSON.stringify(j.error));
      return j.result;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("solana rpc failed");
}

function pct(arr, p) {
  if (!arr.length) return null;
  const a = [...arr].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))];
}

function keyOf(k) { return typeof k === "string" ? k : k && k.pubkey; }

export async function readSolana({ blocks = 4, collectPrograms = true } = {}) {
  const slot = await solRpc("getSlot", [{ commitment: "confirmed" }]);
  const prios = [];
  let txCount = 0;
  let failed = 0;
  const prog = new Map();
  const slotsUsed = [];
  let s = slot - 3;
  let attempts = 0;
  while (slotsUsed.length < blocks && attempts < blocks * 4) {
    attempts++;
    let b = null;
    try {
      b = await solRpc("getBlock", [s, { encoding: "json", transactionDetails: "full", rewards: false, maxSupportedTransactionVersion: 1, commitment: "confirmed" }]);
    } catch (e) { b = null; }
    s--;
    if (!b || !Array.isArray(b.transactions)) continue;
    slotsUsed.push(s + 1);
    for (const tx of b.transactions) {
      const meta = tx.meta || {};
      const msg = tx.transaction && tx.transaction.message ? tx.transaction.message : {};
      const nsig = msg.header ? msg.header.numRequiredSignatures : 1;
      const prio = Math.max(0, (meta.fee || 0) - 5000 * nsig);
      prios.push(prio);
      txCount++;
      if (meta.err) { failed++; continue; }
      if (!collectPrograms) continue;
      const keys = msg.accountKeys || [];
      const set = new Set();
      for (const ix of msg.instructions || []) {
        const k = keyOf(keys[ix.programIdIndex]);
        if (k) set.add(k);
      }
      for (const inner of meta.innerInstructions || []) {
        for (const ix of inner.instructions || []) {
          const k = keyOf(keys[ix.programIdIndex]);
          if (k) set.add(k);
        }
      }
      for (const k of set) {
        const st = prog.get(k) || { program: k, txCount: 0, prioLamports: 0 };
        st.txCount++; st.prioLamports += prio;
        prog.set(k, st);
      }
    }
  }
  let perf = null;
  try {
    const ps = await solRpc("getRecentPerformanceSamples", [5]);
    const tps = ps.map((x) => (x.samplePeriodSecs ? x.numNonVoteTransactions / x.samplePeriodSecs : null)).filter((x) => x != null);
    perf = tps.length ? Math.round(tps.reduce((a, b) => a + b, 0) / tps.length) : null;
  } catch { perf = null; }

  const programs = [...prog.values()].map((p) => ({
    ...p,
    infra: SOL_INFRA[p.program] || null,
    known: SOL_KNOWN[p.program] || null,
    explorer: "https://solscan.io/account/" + p.program,
  })).sort((a, b) => b.prioLamports - a.prioLamports || b.txCount - a.txCount);

  const p90 = pct(prios, 90);
  return {
    chain: "SOL",
    chainLabel: "Solana 主网",
    unit: "lamports 优先费(p90)",
    gas: p90,
    metrics: {
      priorityFeeP90Lamports: p90,
      priorityFeeMedianLamports: pct(prios, 50),
      priorityFeeP99Lamports: pct(prios, 99),
      slots: slotsUsed,
      txCount,
      failedTxCount: failed,
      nonVoteTps: perf,
      signalNote: "Solana 没有 gas price。指标 = 最近几个已确认区块中，每笔交易实付优先费（手续费 − 5000×签名数）的 p90，单位 lamports。",
    },
    programs,
    source: SOL_RPCS[0],
    explorer: "https://solscan.io/",
  };
}

export function attributeSolana(reading) {
  const progs = (reading.programs || []).filter((p) => !p.infra);
  const top = progs[0] || null;
  const byCount = [...progs].sort((a, b) => b.txCount - a.txCount)[0] || null;
  const label = (p) => (p.known ? p.known + " " : "程序 ") + p.program.slice(0, 4) + "…" + p.program.slice(-4);
  const parts = [];
  parts.push("优先费 p90 " + reading.gas + " lamports");
  if (top) parts.push("按优先费合计排第一的非基础设施程序：" + label(top) + "，" + top.txCount + " 笔，优先费合计 " + top.prioLamports + " lamports");
  if (byCount && top && byCount.program !== top.program) parts.push("按交易数最多：" + label(byCount) + "，" + byCount.txCount + " 笔");
  parts.push("Solana 程序不等于 mint 项目，项目名和 mint 网站通常无法从程序 ID 直接确认");
  return {
    projectName: top && top.known ? top.known + "（程序）" : null,
    supplyHint: null,
    mintSite: null,
    mintSiteNote: "未找到 mint 网站",
    summary: parts.join("；") + "。",
    top: top ? { address: top.program, explorer: top.explorer, method: null, mintLike: false } : null,
    topContracts: progs.slice(0, 6).map((p) => ({ address: p.program, txCount: p.txCount, gasUsed: p.prioLamports, method: p.known || "未知程序", explorer: p.explorer })),
    scannedBlocks: (reading.metrics.slots || []).length,
  };
}
