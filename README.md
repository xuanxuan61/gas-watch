# gas-watch

静态站监测 BTC / ETH / BSC(BNB) / OKB(X Layer) / Base / Solana 的手续费异动，并按分级规则报警。

线上：https://xuanxuan61.github.io/gas-watch/

## 报警规则

1. **gas/手续费异动只启动监测**，不直接给用户报警、不播报。
2. **NFT / 其他 / BTC**：15 分钟窗口唯一参与地址 ≥8，且 ≥ 前一窗口 ×2 → 第 1 次；之后唯一地址 ≥ 第 1 次时的 ×2 → 第 2 次。
3. **代币**：相对异动起点涨 ≥30% → 第 1 次；相对第 1 次报警价再涨 ≥50% → 第 2 次。无可靠价格则标「价格未知」，不报价格警。
4. 分类：EVM 用 ERC165/`decimals` 等判断 NFT/代币；Solana 分不清就归「其他」；BTC 按铭文/符文相似交易聚类。
5. mint 网站找不到就写未找到，不编造。

## 运行方式

- **页面打开时**：浏览器每 30 秒查公开 RPC（不消耗 AI token）。提示音需先点「开启提示音」。
- **页面关闭时**：GitHub Actions 约每 5 分钟写 `data/` 作慢速记录。

## 本地

```bash
node scripts/monitor.mjs
```
