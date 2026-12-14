# gas-watch

监测链：BTC、Ethereum 主网、OKB 主网（X Layer）、BSC 主网（BNB Smart Chain，chainId 56）、Base 主网、Solana 主网。

演示页（演示，不是真实告警）：https://xuanxuan61.github.io/gas-watch/demo.html

监测 **BTC / Ethereum 主网 / OKB 主网（X Layer）** 的 gas / 手续费异动，并在异动时尝试归因到近期区块里最耗 gas 的合约。

- 静态站：GitHub Pages
- 定时任务：GitHub Actions（约每 5 分钟）
- **不消耗** Grok / AI token；只用公开 RPC 与 mempool.space

## 在线页面

https://xuanxuan61.github.io/gas-watch/

## OKB 主网选哪条链？

选用 **X Layer**（chainId **196**，原生 gas 代币 **OKB**）。
依据：https://web3.okx.com/onchainos/dev-docs/xlayer/developer/build-on-xlayer/network-information
旧 OKX Chain（OKC）不是当前「OKB 主网 gas」的所指。

## 异动怎么判？

| 链 | 主信号 | 规则（启发式） |
|---|---|---|
| BTC | fastestFee sat/vB | 相对滚动中位数约 x2.5，且有绝对抬升 |
| ETH | eth_gasPrice / baseFee，辅以利用率 | 相对中位数约 x2，或利用率飙高 |
| X Layer | **优先区块利用率**，辅以 gasPrice | X Layer gasPrice 常年约 0.02 gwei，几乎不动 |

基线来自仓库内 data/history.json（最多约 96 个点，约 24 小时 @15min）。

## 归因与 mint 网站

- EVM：扫描近几个区块的 receipt，按 to 地址聚合 gasUsed，看 input 前 4 字节是否像 mint/claim。
- mint 网站 / 项目名 / 总量：免费公开接口无法可靠解析时，页面会写「未找到 mint 网站 / 未知」，绝不编造。
- BTC：只能描述 mempool 拥塞，不能归因到单一 mint 站。

## 本地跑一次

```bash
node scripts/monitor.mjs
FORCE_ATTRIBUTION=1 node scripts/monitor.mjs
```

## Actions 额度

公开仓库的 GitHub Actions 对免费账号基本够用。每 5 分钟一次约 288 次/天；单次通常不到 1 分钟。

## 30 秒实时检测与提示音

网页打开时，浏览器每 30 秒直接请求公开接口（mempool.space、publicnode、Base、X Layer、BSC publicnode、Solana publicnode），在页面里判断异动。只在页面打开时生效，关掉页面就不会每 30 秒查。GitHub Actions 保留为页面没打开时的慢速记录（计划每 5 分钟，可能延迟）。

点「开启提示音」后，新异动会响提示音并按链播报：BTC异动 / ETH异动 / OKB异动 / BSC异动 / Base异动 / Solana异动。同一条异动持续期间不重复播报。

Solana 官方 RPC api.mainnet-beta.solana.com 对带网页 Origin 的请求返回 403，所以浏览器端改用 solana-rpc.publicnode.com。

BSC：baseFee 为 0，gasPrice 通常停在约 0.05 gwei，异动主要看区块利用率。浏览器端用 bsc-rpc.publicnode.com（备用 bsc-dataseed.bnbchain.org、bsc.drpc.org），这些公开节点允许网页跨域读取。predict.fun 预测市场的结果代币（ERC-1155）会产生类似铸造的事件，归因时会排除。

GitHub Actions 的 schedule 由 GitHub 调度，可能延迟数小时或被丢弃；页面打开时的 30 秒检查不依赖它。
