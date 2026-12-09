export type Decision = 'accepted' | 'rejected' | 'bonus'

export type TokenEvent = {
  id: number
  round: number
  position: number
  text: string
  source: 'draft' | 'verifier'
  decision: Decision
  pageId: string
}

export type CachePage = {
  id: string
  slots: Array<TokenEvent | null>
  used: number
  refs: number
  state: 'active' | 'free'
}

export type RoundStatus = 'committed' | 'blocked'

export type RoundRecord = {
  id: number
  proposed: number
  accepted: number
  rejected: number
  committed: number
  rolledBack: number
  elapsedMs: number
  cacheBytes: number
  status: RoundStatus
  requiredPages: number
  budgetPages: number
}

export type LabState = {
  draftLength: number
  pageSize: number
  pageBudget: number
  tokens: TokenEvent[]
  pages: CachePage[]
  records: RoundRecord[]
  nextEventId: number
  nextPageId: number
}

export type RoundOptions = {
  /** Force the leading accepted run instead of reading it from the fixed pattern. */
  acceptCount?: number
}

export const PAGE_BYTES = 4096
export const DEFAULT_PAGE_BUDGET = 12
export const MIN_PAGE_BUDGET = 1
export const MAX_PAGE_BUDGET = 32
const ACCEPTANCE_PATTERN = [true, true, false, true, true, true, true, false, true, true, true, false]
const DRAFT_WORDS = ['the', 'model', 'cache', 'keeps', 'state', 'aligned', 'while', 'tokens', 'move', 'forward', 'through', 'pages']
const TARGET_WORDS = ['the', 'model', 'runtime', 'keeps', 'context', 'aligned', 'while', 'buffer', 'move', 'ahead', 'through', 'sequence']

export function createInitialState(draftLength = 4, pageSize = 4, pageBudget = DEFAULT_PAGE_BUDGET): LabState {
  return {
    draftLength,
    pageSize,
    pageBudget: clampBudget(pageBudget),
    tokens: [],
    pages: [],
    records: [],
    nextEventId: 1,
    nextPageId: 1,
  }
}

function clampBudget(value: number): number {
  return Math.min(MAX_PAGE_BUDGET, Math.max(MIN_PAGE_BUDGET, Math.round(value)))
}

function cloneState(state: LabState): LabState {
  return {
    ...state,
    tokens: state.tokens.slice(),
    pages: state.pages.map((page) => ({ ...page, slots: page.slots.slice() })),
    records: state.records.slice(),
  }
}

export function activePageCount(state: LabState): number {
  return state.pages.filter((page) => page.state === 'active').length
}

export function tokenWord(position: number, accepted: boolean): string {
  const words = accepted ? DRAFT_WORDS : TARGET_WORDS
  return words[position % words.length]
}

function hasDraftPage(pages: CachePage[], pageSize: number): CachePage | undefined {
  return pages.find((page) => page.state === 'active' && page.used < pageSize)
}

function acquirePage(state: LabState): CachePage {
  const freePage = state.pages.find((page) => page.state === 'free')
  if (freePage) {
    freePage.slots = Array.from({ length: state.pageSize }, () => null)
    freePage.used = 0
    freePage.refs = 1
    freePage.state = 'active'
    return freePage
  }
  const page: CachePage = {
    id: 'P' + String(state.nextPageId).padStart(2, '0'),
    slots: Array.from({ length: state.pageSize }, () => null),
    used: 0,
    refs: 1,
    state: 'active',
  }
  state.nextPageId += 1
  state.pages.push(page)
  return page
}

function appendToken(state: LabState, token: Omit<TokenEvent, 'id' | 'pageId'>): TokenEvent {
  const page = hasDraftPage(state.pages, state.pageSize) ?? acquirePage(state)
  const event = { ...token, id: state.nextEventId, pageId: page.id }
  state.nextEventId += 1
  page.slots[page.used] = event
  page.used += 1
  state.tokens.push(event)
  return event
}

function truncateCache(state: LabState, length: number): number {
  const rolledBack = state.tokens.splice(length)
  const activePages = state.pages.filter((page) => page.state === 'active')
  for (const page of activePages) {
    page.slots = Array.from({ length: state.pageSize }, () => null)
    page.used = 0
  }
  for (const token of state.tokens) {
    const page = state.pages.find((item) => item.id === token.pageId)
    if (!page) continue
    const slot = page.slots.findIndex((item) => item === null)
    page.slots[slot] = token
    page.used = Math.max(page.used, slot + 1)
  }
  for (const page of state.pages) {
    if (page.state === 'active' && page.used === 0) {
      page.refs = 0
      page.state = 'free'
    }
  }
  return rolledBack.length
}

function leadingAccepts(start: number, draftLength: number, pattern: boolean[]): number {
  let accepts = 0
  for (let offset = 0; offset < draftLength; offset += 1) {
    if (!pattern[(start + offset) % pattern.length]) break
    accepts += 1
  }
  return accepts
}

type BuildResult = { accepted: number; rejected: number; rolledBack: number; peakPages: number }

/**
 * Appends a whole verification result to `state`: every draft candidate first,
 * then rollback of the rejected tail and the verifier replacement token.
 * Page storage grows as needed; the caller decides whether the result fits the budget.
 */
function buildVerification(state: LabState, start: number, round: number, options?: RoundOptions): BuildResult {
  const accepts = options?.acceptCount === undefined
    ? leadingAccepts(start, state.draftLength, ACCEPTANCE_PATTERN)
    : Math.min(state.draftLength, Math.max(0, Math.round(options.acceptCount)))
  let accepted = 0
  let peakPages = activePageCount(state)
  for (let offset = 0; offset < state.draftLength; offset += 1) {
    const matches = offset < accepts
    appendToken(state, {
      round,
      position: start + offset,
      text: tokenWord(start + offset, true),
      source: 'draft',
      decision: matches ? 'accepted' : 'rejected',
    })
    peakPages = Math.max(peakPages, activePageCount(state))
    if (matches) accepted += 1
  }

  const rejected = accepts < state.draftLength ? 1 : 0
  let rolledBack = 0
  if (rejected) {
    rolledBack = truncateCache(state, start + accepted)
    appendToken(state, {
      round,
      position: start + accepted,
      text: tokenWord(start + accepted, false),
      source: 'verifier',
      decision: 'bonus',
    })
  } else {
    appendToken(state, {
      round,
      position: start + accepted,
      text: tokenWord(start + accepted, false),
      source: 'verifier',
      decision: 'bonus',
    })
  }
  peakPages = Math.max(peakPages, activePageCount(state))
  return { accepted, rejected, rolledBack, peakPages }
}

/**
 * Atomic round: the full verification result is assembled on a scratch copy.
 * If that copy would need more active pages than the budget, nothing is persisted
 * (no draft tokens, no rollback, no committed sequence) and a blocked record is logged.
 */
export function runRound(previous: LabState, options?: RoundOptions): LabState {
  const round = previous.records.length + 1
  const start = previous.tokens.length
  const startedAt = performance.now()
  const trial = cloneState(previous)
  const outcome = buildVerification(trial, start, round, options)
  // The budget must hold the transient peak (draft candidates before rollback),
  // otherwise a half-committed sequence would be visible partway through the round.
  const requiredPages = outcome.peakPages
  const elapsedMs = Math.max(Number.EPSILON, performance.now() - startedAt)
  const state = cloneState(previous)

  if (requiredPages > state.pageBudget) {
    state.records.push({
      id: round,
      proposed: state.draftLength,
      accepted: 0,
      rejected: 0,
      committed: 0,
      rolledBack: 0,
      elapsedMs,
      cacheBytes: activePageCount(state) * PAGE_BYTES,
      status: 'blocked',
      requiredPages,
      budgetPages: state.pageBudget,
    })
    return state
  }

  trial.records.push({
    id: round,
    proposed: trial.draftLength,
    accepted: outcome.accepted,
    rejected: outcome.rejected,
    committed: trial.tokens.length - start,
    rolledBack: outcome.rolledBack,
    elapsedMs,
    cacheBytes: activePageCount(trial) * PAGE_BYTES,
    status: 'committed',
    requiredPages,
    budgetPages: trial.pageBudget,
  })
  return trial
}

/**
 * Frees the active page holding the newest committed tokens. Context is trimmed
 * back to the remaining prefix so the freed page can be reused by later rounds.
 */
export function releaseTailPage(previous: LabState): LabState {
  const state = cloneState(previous)
  if (!state.tokens.length) return state
  let tailPageId = state.tokens[0].pageId
  let tailPosition = state.tokens[0].position
  for (const token of state.tokens) {
    if (token.position >= tailPosition) {
      tailPosition = token.position
      tailPageId = token.pageId
    }
  }
  const pageTokens = state.tokens.filter((token) => token.pageId === tailPageId)
  const cutoff = Math.min(...pageTokens.map((token) => token.position))
  truncateCache(state, cutoff)
  return state
}

export function setDraftLength(state: LabState, value: number): LabState {
  return { ...state, draftLength: Math.min(8, Math.max(1, Math.round(value))) }
}

export function setPageSize(state: LabState, value: number): LabState {
  const pageSize = Math.min(16, Math.max(2, Math.round(value)))
  const next = createInitialState(state.draftLength, pageSize, state.pageBudget)
  next.nextPageId = state.nextPageId
  return next
}

/** Changing the budget keeps the experiment; a lower cap evicts tail pages until it holds. */
export function setPageBudget(previous: LabState, value: number): LabState {
  let state = cloneState(previous)
  state.pageBudget = clampBudget(value)
  while (activePageCount(state) > state.pageBudget) state = releaseTailPage(state)
  return state
}

export function invariantReport(state: LabState): string[] {
  const errors: string[] = []
  const positions = state.tokens.map((token) => token.position)
  if (positions.some((position, index) => position !== index)) errors.push('Token position differs from committed index')
  if (activePageCount(state) > state.pageBudget) errors.push('Active pages exceed the budget')
  for (const page of state.pages) {
    const filled = page.slots.filter(Boolean).length
    if (page.state === 'active' && page.used > state.pageSize) errors.push(page.id + ' exceeds its slot capacity')
    if (page.state === 'active' && filled !== page.used) errors.push(page.id + ' used count differs from its slots')
    if (page.state === 'free' && (filled !== 0 || page.refs !== 0)) errors.push(page.id + ' free page retains a slot or reference')
  }
  const activeIds = new Set(state.pages.filter((page) => page.state === 'active').map((page) => page.id))
  if (state.tokens.some((token) => !activeIds.has(token.pageId))) errors.push('Committed token points at an inactive page')
  return errors
}

export function benchmark(draftLength: number, rounds = 20, pageBudget = DEFAULT_PAGE_BUDGET): RoundRecord[] {
  let state = createInitialState(draftLength, 4, pageBudget)
  for (let index = 0; index < rounds; index += 1) state = runRound(state)
  return state.records
}

export type BoundaryRow = {
  id: 'before' | 'after'
  label: string
  records: RoundRecord[]
  committed: number
  throughput: number
  peakPages: number
  peakBytes: number
  blockedRounds: number
  completedRounds: number
  releasedTokens: number
  resumedCommitted: number
  resumedStatus: RoundStatus
}

export type BoundaryStudy = {
  pageSize: number
  draftLength: number
  budgetPages: number
  budgetBytes: number
  rows: BoundaryRow[]
}

/**
 * Accepted-run length that puts the first rejected draft candidate on the last
 * slot of the current page (`before`) or the first slot of the next page (`after`).
 */
export function boundaryAcceptCount(id: 'before' | 'after', start: number, pageSize: number): number {
  const offset = start % pageSize
  if (id === 'before') return (pageSize - 1 - offset + pageSize) % pageSize
  const accepts = (pageSize - offset) % pageSize
  return accepts === 0 ? pageSize : accepts
}

function summarizeBoundary(
  id: BoundaryRow['id'],
  label: string,
  draftLength: number,
  pageSize: number,
  budget: number,
  rounds: number,
): BoundaryRow {
  let state = createInitialState(draftLength, pageSize, budget)
  let peakPages = 0
  for (let index = 0; index < rounds; index += 1) {
    const acceptCount = boundaryAcceptCount(id, state.tokens.length, pageSize)
    state = runRound(state, { acceptCount })
    peakPages = Math.max(peakPages, activePageCount(state))
  }
  const committed = state.records.reduce((sum, row) => sum + row.committed, 0)
  const elapsed = state.records.reduce((sum, row) => sum + row.elapsedMs, 0)
  const released = releaseTailPage(state)
  const resumed = runRound(released, { acceptCount: boundaryAcceptCount(id, released.tokens.length, pageSize) })
  const resumedRecord = resumed.records.at(-1)!
  return {
    id,
    label,
    records: state.records,
    committed,
    throughput: elapsed ? committed / elapsed * 1000 : 0,
    peakPages,
    peakBytes: peakPages * PAGE_BYTES,
    blockedRounds: state.records.filter((row) => row.status === 'blocked').length,
    completedRounds: state.records.filter((row) => row.status === 'committed').length,
    releasedTokens: released.tokens.length === state.tokens.length ? 0 : state.tokens.length - released.tokens.length,
    resumedCommitted: resumedRecord.committed,
    resumedStatus: resumedRecord.status,
  }
}

/**
 * Rejection immediately before a page boundary versus immediately after it.
 * Both arms share one hard active-page budget, so the comparison shows how the
 * boundary position changes completable tokens and the transient memory peak.
 */
export function compareBoundaryRejections(
  budget = 4,
  pageSize = 4,
  draftLength = 8,
  rounds = 12,
): BoundaryStudy {
  return {
    pageSize,
    draftLength,
    budgetPages: budget,
    budgetBytes: budget * PAGE_BYTES,
    rows: [
      summarizeBoundary('before', '拒绝发生在页边界前', draftLength, pageSize, budget, rounds),
      summarizeBoundary('after', '拒绝发生在页边界后', draftLength, pageSize, budget, rounds),
    ],
  }
}
