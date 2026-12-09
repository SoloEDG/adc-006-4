import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  compareBoundaryRejections, createInitialState, invariantReport, releaseTailPage,
  runRound, setPageBudget, setPageSize,
} from './domain'

describe('speculative decode state', () => {
  it('keeps token positions and page references valid across a rejection', () => {
    let state = createInitialState(4, 2)
    state = runRound(state)
    assert.equal(state.records[0].rejected, 1)
    assert.equal(state.records[0].rolledBack, 2)
    assert.deepEqual(state.tokens.map((token) => token.position), [0, 1, 2])
    assert.deepEqual(invariantReport(state), [])
  })

  it('reuses an empty page after a rejected tail is rolled back', () => {
    let state = createInitialState(8, 2)
    state = runRound(state)
    const pageCount = state.pages.length
    const released = state.pages.filter((page) => page.state === 'free').map((page) => page.id)
    assert.ok(released.length > 0)
    state = runRound(state)
    assert.ok(state.pages.length > pageCount)
    assert.ok(state.pages.length < pageCount + 4)
    assert.ok(released.some((id) => state.pages.find((page) => page.id === id)?.state === 'active'))
    assert.deepEqual(invariantReport(state), [])
  })

  it('starts a clean cache when page capacity changes', () => {
    let state = runRound(createInitialState(4, 4))
    state = setPageSize(state, 8)
    assert.equal(state.tokens.length, 0)
    assert.equal(state.pageSize, 8)
  })
})

describe('hard active-page budget', () => {
  it('commits nothing when a full verification result needs more pages than the budget', () => {
    // pageSize 4, budget 2 => 8 slots. A fully accepted 8-token draft fills both
    // pages and the verifier bonus token would need a third one: blocked.
    let state = createInitialState(8, 4, 2)
    state = runRound(state, { acceptCount: 8 })
    assert.equal(state.tokens.length, 0)
    assert.equal(state.pages.filter((page) => page.state === 'active').length, 0)
    const blocked = state.records.at(-1)!
    assert.equal(blocked.status, 'blocked')
    assert.equal(blocked.committed, 0)
    assert.equal(blocked.rolledBack, 0)
    assert.equal(blocked.requiredPages, 3, '8 draft tokens + bonus span 3 pages of 4')
    assert.deepEqual(invariantReport(state), [])
  })

  it('never leaves a half-committed draft behind, even at a page boundary rejection', () => {
    let state = createInitialState(8, 4, 2)
    state = runRound(state, { acceptCount: 3 })
    const before = state.tokens.length
    state = runRound(state, { acceptCount: 4 })
    assert.ok(state.tokens.length < before + 8, 'blocked round must not append draft tokens')
    assert.deepEqual(invariantReport(state), [])
  })

  it('keeps the active page count under the budget across many critical rounds', () => {
    let state = createInitialState(8, 4, 3)
    for (let index = 0; index < 40; index += 1) {
      state = runRound(state, { acceptCount: 3 })
      assert.ok(state.pages.filter((page) => page.state === 'active').length <= state.pageBudget)
      assert.deepEqual(invariantReport(state), [])
    }
    assert.ok(state.records.some((row) => row.status === 'blocked'))
    assert.ok(state.records.some((row) => row.status === 'committed'))
  })

  it('blocked rounds leave exactly-full and zero-free-page states untouched', () => {
    // Round 1 fully accepts: 4 draft tokens fill P01, the bonus token opens P02.
    let state = createInitialState(4, 4, 2)
    state = runRound(state, { acceptCount: 4 })
    assert.equal(state.tokens.length, 5)
    assert.equal(state.pages.filter((page) => page.state === 'active').length, 2)
    assert.equal(state.pages.some((page) => page.state === 'free'), false)
    // Round 2: 3 accepted candidates fill P02 to the last slot; the rejected
    // candidate would need a third page, so the round is blocked.
    state = runRound(state, { acceptCount: 3 })
    assert.equal(state.tokens.length, 5, 'blocked round must not append any token')
    assert.equal(state.records[1].status, 'blocked')
    assert.equal(state.records[1].cacheBytes, 2 * 4096)
    assert.equal(state.records[1].requiredPages, 3)
    assert.equal(state.pages.filter((page) => page.state === 'active').length, 2)
    assert.equal(state.pages.some((page) => page.state === 'free'), false)
    assert.deepEqual(invariantReport(state), [])
  })

  it('restores the original commit rate after a page is released', () => {
    // Two 4-token rounds fill both pages; each round's transient draft peak fits.
    let state = createInitialState(4, 4, 2)
    state = runRound(state, { acceptCount: 3 })
    state = runRound(state, { acceptCount: 3 })
    assert.equal(state.records[0].committed, 4)
    assert.equal(state.records[1].committed, 4)
    assert.equal(state.pages.some((page) => page.state === 'free'), false)
    // A third round transiently needs a third page: blocked, commit rate 0.
    state = runRound(state, { acceptCount: 3 })
    assert.equal(state.records[2].status, 'blocked')
    assert.equal(state.records[2].committed, 0)
    assert.equal(state.tokens.length, 8)
    // Freeing the tail page trims context to P01 and the original rate resumes.
    const released = releaseTailPage(state)
    assert.equal(released.tokens.length, 4)
    assert.equal(released.pages.filter((page) => page.state === 'free').length, 1)
    const resumed = runRound(released, { acceptCount: 3 })
    assert.equal(resumed.records.at(-1)!.status, 'committed')
    assert.equal(resumed.records.at(-1)!.committed, 4)
    assert.equal(resumed.records.at(-1)!.accepted, 3)
  })

  it('low budget eviction keeps the cache inside the cap', () => {
    let state = createInitialState(4, 4, 12)
    state = runRound(state)
    state = runRound(state)
    const trimmed = setPageBudget(state, 1)
    assert.ok(trimmed.pages.filter((page) => page.state === 'active').length <= 1)
    assert.deepEqual(invariantReport(trimmed), [])
  })

  it('compares rejection before and after a page boundary', () => {
    const study = compareBoundaryRejections(4, 4, 8, 12)
    const before = study.rows.find((row) => row.id === 'before')!
    const after = study.rows.find((row) => row.id === 'after')!
    assert.ok(before.blockedRounds > 0 && after.blockedRounds > 0)
    assert.ok(before.committed > after.committed)
    assert.ok(before.peakPages <= study.budgetPages && after.peakPages <= study.budgetPages)
    assert.equal(before.resumedStatus, 'committed')
    assert.equal(after.resumedStatus, 'committed')
  })
})
