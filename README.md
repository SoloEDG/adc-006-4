# ADC-006 Spec Decode Lab

推测解码与分页 KV Cache 的确定性浏览器模拟器。每轮生成草稿候选，由验证模型逐 token 判定；遇到拒绝时只保留已接受前缀和验证模型替代 token。实验台呈现缓存页活跃/空闲状态、接受与拒绝记录，并用固定 20 轮负载对比草稿长度。

## Run

```sh
npm install
npm run dev
npm run typecheck
npm run build
```

浏览器计时是相对演示数据，不代表真实 GPU/模型吞吐或显存占用。缓存页按固定 4 KiB 记账；页槽容量可调整。验证序列固定以支持重复观察。

## Modules

- Draft / verifier trace: proposal candidates, token decisions, committed output, and bonus token.
- KV cache: page slot ownership, active and reusable pages, and position/reference invariants.
- Accept / reject ledger: round-level proposals, rollback and committed counts, including budget-blocked rounds.
- Throughput comparison: fixed-round throughput and active cache occupancy for draft lengths 2, 4, 6 and 8 under one shared budget.
- Page-boundary study: rejection before versus after a page boundary, compared on completable tokens and the memory cap.

## Hard active-page budget

`pageBudget` caps the number of active pages. A round is assembled off-state on a scratch copy and is either committed whole or rejected whole:

- The required page count is the round's transient peak, because every draft candidate occupies a page slot before the rejected tail is rolled back.
- If that peak does not fit the budget, nothing is written: no draft tokens, no rollback, no committed prefix; the ledger records a `blocked` round with `committed = 0`.
- Active pages never exceed `pageBudget`, including while a round is in flight.
- Lowering the budget evicts tail pages until the cap holds; `releaseTailPage` frees the newest page so a blocked experiment can resume at its original commit rate.

The page-boundary study arms a round so the first rejected candidate lands on the last slot of the current page ("before") or the first slot of the next page ("after"). The extra transient page makes the after case hit the cap sooner; both arms are then resumed after a page release to confirm the original commit rate returns.

## Baseline scope

This is the frozen starting implementation for the `adc-006` prompt set. It intentionally provides the five user-facing modules requested in the brief. Incremental candidate goals and their observed baseline gaps are recorded in `../.pinru-audits/adc-006/acceptance.json`.
