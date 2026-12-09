import { useMemo, useState } from 'react'
import {
  Activity, ArrowDownToLine, ArrowRight, Boxes, Check, CirclePlay, Gauge,
  Layers3, RotateCcw, ShieldCheck, StepForward, Trash2, X,
} from 'lucide-react'
import {
  activePageCount, benchmark, compareBoundaryRejections, createInitialState, invariantReport,
  PAGE_BYTES, releaseTailPage, runRound, setDraftLength, setPageBudget, setPageSize,
  MAX_PAGE_BUDGET, MIN_PAGE_BUDGET, type LabState,
} from './domain'

type View = 'trace' | 'draft' | 'cache' | 'records' | 'compare'
const views: Array<{ id: View; label: string; icon: typeof Activity }> = [
  { id: 'trace', label: '解码轨迹', icon: Activity },
  { id: 'draft', label: '草稿与验证', icon: ShieldCheck },
  { id: 'cache', label: 'KV Cache', icon: Layers3 },
  { id: 'records', label: '接受 / 拒绝', icon: Boxes },
  { id: 'compare', label: '吞吐对比', icon: Gauge },
]

function formatBytes(value: number) {
  return (value / 1024).toFixed(0) + ' KiB'
}

export default function App() {
  const [state, setState] = useState<LabState>(() => createInitialState())
  const [view, setView] = useState<View>('trace')
  const [comparisonLength, setComparisonLength] = useState(4)
  const errors = invariantReport(state)
  const latest = state.records.at(-1)
  const activePages = state.pages.filter((page) => page.state === 'active')
  const freePages = state.pages.filter((page) => page.state === 'free')
  const budgetUsed = activePageCount(state)
  const lastBlocked = [...state.records].reverse().find((record) => record.status === 'blocked')
  const latestBlocked = latest?.status === 'blocked'
  const metrics = useMemo(() => {
    const rows = state.records
    return {
      accepted: rows.reduce((total, row) => total + row.accepted, 0),
      rejected: rows.reduce((total, row) => total + row.rejected, 0),
      tokens: rows.reduce((total, row) => total + row.committed, 0),
      blocked: rows.filter((row) => row.status === 'blocked').length,
      throughput: rows.length ? rows.reduce((total, row) => total + row.committed, 0) / rows.reduce((total, row) => total + row.elapsedMs, 0) * 1000 : 0,
    }
  }, [state.records])
  const comparisonData = useMemo(() => [2, 4, 6, 8].map((length) => {
    const rows = benchmark(length, 20, state.pageBudget)
    const elapsed = rows.reduce((sum, row) => sum + row.elapsedMs, 0)
    return {
      length,
      rows,
      tokens: rows.reduce((sum, row) => sum + row.committed, 0),
      blocked: rows.filter((row) => row.status === 'blocked').length,
      throughput: elapsed ? rows.reduce((sum, row) => sum + row.committed, 0) / elapsed * 1000 : 0,
      peakCache: state.pageBudget * PAGE_BYTES,
    }
  }), [state.pageBudget])
  const boundaryStudy = useMemo(
    () => compareBoundaryRejections(state.pageBudget, state.pageSize, Math.max(state.draftLength, state.pageSize + 1), 12),
    [state.pageBudget, state.pageSize, state.draftLength],
  )

  function step() {
    setState((current) => runRound(current))
  }

  function runSeveral(count = 5) {
    setState((current) => {
      let next = current
      for (let index = 0; index < count; index += 1) next = runRound(next)
      return next
    })
  }

  function reset() {
    setState((current) => createInitialState(current.draftLength, current.pageSize, current.pageBudget))
  }

  function changePageSize(value: number) {
    setState((current) => setPageSize(current, value))
  }

  function changePageBudget(value: number) {
    setState((current) => setPageBudget(current, value))
  }

  function releasePage() {
    setState((current) => releaseTailPage(current))
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#trace" onClick={() => setView('trace')} aria-label="Spec Decode Lab 首页">
          <span className="brand-mark"><span /></span>
          <span><strong>SPEC DECODE</strong><small>INFERENCE LAB</small></span>
        </a>
        <div className="project-status"><span className="live-dot" /> 本地模拟器 <span className="status-divider" /> run {String(state.records.length).padStart(3, '0')}</div>
        <div className="top-actions"><span className="model-tag">DRAFT-7B <ArrowRight size={12} /> VERIFY-70B</span><button className="icon-button" title="重置实验" aria-label="重置实验" onClick={reset}><RotateCcw size={16} /></button></div>
      </header>

      <main>
        <section className="workspace-heading">
          <div><div className="eyebrow">SPECULATIVE DECODING / ROLLBACK STUDY</div><h1>推测解码实验台</h1><p>逐轮检查草稿验证、缓存页回收与生成效率。</p></div>
          <div className="heading-metrics">
            <div><span>已提交 TOKEN</span><strong>{String(state.tokens.length).padStart(3, '0')}</strong></div>
            <div><span>接纳率</span><strong>{metrics.accepted + metrics.rejected ? Math.round(metrics.accepted / (metrics.accepted + metrics.rejected) * 100) : 0}<i>%</i></strong></div>
            <div><span>当前吞吐</span><strong>{metrics.throughput.toFixed(1)}<i> tok/s</i></strong></div>
            <div><span>整轮拒绝</span><strong className={metrics.blocked ? 'blocked-value' : ''}>{metrics.blocked}<i> 次</i></strong></div>
          </div>
        </section>

        <div className="toolbar">
          <nav className="view-tabs" aria-label="实验模块">
            {views.map(({ id, label, icon: Icon }) => <button key={id} className={view === id ? 'view-tab active' : 'view-tab'} onClick={() => setView(id)} aria-current={view === id ? 'page' : undefined}><Icon size={15} /><span>{label}</span></button>)}
          </nav>
          <div className="run-controls">
            <button className="icon-button" title="单步执行" aria-label="单步执行" onClick={step}><StepForward size={16} /></button>
            <button className="run-button" onClick={() => runSeveral(5)}><CirclePlay size={16} />运行 5 轮</button>
            <button className="icon-button" title="重置实验" aria-label="重置实验" onClick={reset}><RotateCcw size={16} /></button>
          </div>
        </div>

        {view === 'trace' && <section className="trace-layout">
          <div className="primary-column">
            <section className="panel decode-panel">
              <div className="panel-heading"><div><div className="panel-kicker">ROUND {String(state.records.length + 1).padStart(2, '0')}</div><h2>本轮推测与验证</h2></div><span className="model-tag small">position {state.tokens.length}</span></div>
              <div className="step-lanes">
                <div className="lane-head"><span className="lane-dot draft-dot" />草稿模型 <span className="lane-meta">提议 {state.draftLength} tokens</span></div>
                <div className="token-row">
                  {Array.from({ length: state.draftLength }, (_, index) => {
                    const position = state.tokens.length + index
                    const match = ![2, 7, 11].includes(position % 12)
                    return <div className={match ? 'token draft-token pending' : 'token draft-token rejected-preview'} key={index}><span className="token-index">{position}</span>{['the', 'model', 'cache', 'keeps', 'state', 'aligned', 'while', 'tokens', 'move', 'forward', 'through', 'pages'][position % 12]}{match ? <Check size={13} /> : <X size={13} />}</div>
                  })}
                  <div className="bonus-token"><span>+</span> verifier bonus</div>
                </div>
                <div className="verify-flow"><span className="flow-line" /><span>验证模型逐 token 比对</span><ArrowDownToLine size={14} /><span className="flow-line" /></div>
                <div className="lane-head"><span className="lane-dot verify-dot" />验证模型 <span className="lane-meta">提交 {latest ? latest.committed : 0} tokens</span></div>
                <div className="token-row committed-row">
                  {latest?.status === 'blocked' ? <div className="empty-state blocked-state">预算不足，整轮未提交任何 token；释放末尾页后可继续。</div> : latest ? state.tokens.filter((token) => token.round === latest.id).map((token) => <div className={'token result-token ' + (token.decision === 'accepted' ? 'accepted' : 'bonus')} key={token.id}><span className="token-index">{token.position}</span>{token.text}<small>{token.decision === 'accepted' ? 'ACCEPT' : 'VERIFY'}</small></div>) : <div className="empty-state">等待首轮验证。单步执行以查看接受与回滚位置。</div>}
                </div>
              </div>
                {latest && <div className={'round-result' + (latest.status === 'blocked' ? ' blocked-result' : '')}><span className={latest.status === 'blocked' ? 'result-icon reject-icon' : latest.rejected ? 'result-icon reject-icon' : 'result-icon accept-icon'}>{latest.status === 'blocked' ? <X size={15} /> : latest.rejected ? <RotateCcw size={15} /> : <Check size={15} />}</span><span>{latest.status === 'blocked' ? '缓存预算不足：本轮整轮拒绝，未写入任何草稿 token（需 ' + latest.requiredPages + ' / ' + latest.budgetPages + ' 页）' : latest.rejected ? '在位置 ' + (state.tokens.length - 1) + ' 拒绝并回滚 ' + latest.rolledBack + ' 个草稿 token' : '草稿全部接纳，验证模型补入 1 个 token'}</span><span className="result-count">+{latest.committed} committed</span></div>}
            </section>
            <section className="panel token-history-panel">
              <div className="panel-heading"><div><div className="panel-kicker">COMMITTED CONTEXT</div><h2>已提交上下文</h2></div><span className="subtle-count">{state.tokens.length} tokens</span></div>
              {state.tokens.length ? <div className="history-tokens">{state.tokens.map((token) => <span key={token.id} className="history-token"><i>{String(token.position).padStart(2, '0')}</i>{token.text}</span>)}</div> : <div className="empty-state">提交序列为空</div>}
            </section>
          </div>
          <aside className="side-column">
            <section className="panel controls-panel"><div className="panel-heading compact"><div><div className="panel-kicker">EXPERIMENT</div><h2>运行参数</h2></div><button className="icon-button" title="恢复默认参数" aria-label="恢复默认参数" onClick={reset}><RotateCcw size={14} /></button></div>
              <label className="field-label" htmlFor="draft-length">草稿长度 <strong>{state.draftLength} tokens</strong></label><input id="draft-length" type="range" min="1" max="8" value={state.draftLength} onChange={(event) => setState((current) => setDraftLength(current, Number(event.target.value)))} />
              <div className="range-labels"><span>1</span><span>8</span></div>
              <label className="field-label" htmlFor="page-size">缓存页容量</label><select id="page-size" value={state.pageSize} onChange={(event) => changePageSize(Number(event.target.value))}><option value={2}>2 tokens / page</option><option value={4}>4 tokens / page</option><option value={8}>8 tokens / page</option></select>
              <label className="field-label budget-label" htmlFor="page-budget">活跃页预算 <strong>{state.pageBudget} pages</strong></label><input id="page-budget" type="range" min={MIN_PAGE_BUDGET} max={MAX_PAGE_BUDGET} value={state.pageBudget} onChange={(event) => changePageBudget(Number(event.target.value))} />
              <div className="range-labels"><span>{MIN_PAGE_BUDGET}</span><span>{MAX_PAGE_BUDGET}</span></div>
              <button className="release-button" onClick={releasePage} disabled={!state.tokens.length}><Trash2 size={13} />释放末尾页</button>
              <div className="control-note"><span className="note-mark"><Check size={12} /></span>整轮验证结果超出预算时整轮拒绝，不保留半提交序列</div>
            </section>
            <section className="panel cache-summary"><div className="panel-heading compact"><div><div className="panel-kicker">MEMORY STATE</div><h2>缓存概况</h2></div><button className="text-link" onClick={() => setView('cache')}>查看页面 <ArrowRight size={13} /></button></div>
              <div className="cache-numbers"><div><span>占用</span><strong>{formatBytes(budgetUsed * PAGE_BYTES)}</strong></div><div><span>活跃 / 预算</span><strong className={budgetUsed >= state.pageBudget ? 'at-cap' : ''}>{budgetUsed}<i> / {state.pageBudget} 页</i></strong></div><div><span>空闲页</span><strong className="free-value">{freePages.length}</strong></div></div>
              <div className="budget-track"><span style={{ width: (budgetUsed / state.pageBudget) * 100 + '%' }} className={budgetUsed >= state.pageBudget ? 'cap' : ''} /></div>
              <div className="budget-caption">上限 {formatBytes(state.pageBudget * PAGE_BYTES)} <span>占总分配 {state.pages.length} 页</span></div>
              {lastBlocked && budgetUsed >= state.pageBudget && <div className="budget-alert"><X size={12} />空间不足：验证结果需要 {lastBlocked.requiredPages} 个活跃页</div>}
              <div className="page-strip">{state.pages.length ? state.pages.map((page) => <div key={page.id} className={'page-cell ' + page.state}><span>{page.id}</span><small>{page.state === 'active' ? page.used + '/' + state.pageSize : 'FREE'}</small></div>) : <span className="empty-inline">首次生成时分配</span>}</div>
            </section>
            <section className={'invariant-status ' + (errors.length ? 'has-error' : '')}><span className="status-icon">{errors.length ? <X size={14} /> : <ShieldCheck size={15} />}</span><div><strong>{errors.length ? '缓存不变量异常' : '缓存不变量通过'}</strong><small>{errors.length ? errors[0] : '位置索引 · 页面槽位 · 引用状态'}</small></div></section>
          </aside>
        </section>}

        {view === 'draft' && <section className="module-view panel"><div className="module-title"><div className="panel-kicker">DRAFT / VERIFIER</div><h2>草稿模型输出与验证判定</h2><p>最近一轮的提议位置、逐 token 判定和验证模型最终提交结果；预算不足时整轮不写入。</p></div>{latest?.status === 'blocked' ? <div className="blocked-banner"><X size={14} />R{String(latest.id).padStart(2, '0')} 需要 {latest.requiredPages} 个活跃页，超出预算 {latest.budgetPages} 页：整轮拒绝，未产生半提交序列。</div> : null}<div className="table-wrap"><table><thead><tr><th>位置</th><th>草稿 token</th><th>验证模型 token</th><th>判定</th><th>结果</th></tr></thead><tbody>{latest ? state.tokens.filter((token) => token.round === latest.id).map((token) => <tr key={token.id}><td className="mono">{token.position}</td><td>{token.source === 'draft' ? token.text : '—'}</td><td>{token.source === 'verifier' ? token.text : token.decision === 'accepted' ? token.text : '—'}</td><td><span className={'decision-pill ' + token.decision}>{token.decision === 'accepted' ? '接受' : token.decision === 'rejected' ? '拒绝' : '替代 token'}</span></td><td>{token.source === 'verifier' ? '已提交' : token.decision === 'accepted' ? '保留 KV' : '回滚草稿'}</td></tr>) : <tr><td colSpan={5} className="empty-cell">{latestBlocked ? '该轮被预算整体拒绝，没有 token 写入已验证序列' : '执行一轮后查看验证明细'}</td></tr>}</tbody></table></div></section>}

        {view === 'cache' && <section className="module-view panel"><div className="module-title"><div className="panel-kicker">PAGED KV CACHE</div><h2>缓存页生命周期</h2><p>活跃页承载已提交 token；空页保留用于后续轮次复用。</p></div><div className="cache-grid">{state.pages.length ? state.pages.map((page) => <article className={'cache-page-card ' + page.state} key={page.id}><div className="cache-page-head"><strong>{page.id}</strong><span>{page.state === 'active' ? 'ACTIVE' : 'FREE'}</span></div><div className="slot-list">{page.slots.map((token, index) => <div className={token ? 'slot filled' : 'slot'} key={index}><span>{String(index).padStart(2, '0')}</span><b>{token?.text ?? 'empty'}</b><small>{token ? 'pos ' + token.position : '—'}</small></div>)}</div><div className="page-foot"><span>{page.used} / {state.pageSize} slots</span><span>refs {page.refs}</span><span>{formatBytes(PAGE_BYTES)}</span></div></article>) : <div className="empty-state">缓存尚未分配。执行一轮开始观察页创建与占用。</div>}</div><div className="cache-ledger"><span><i className="legend-swatch active-swatch" />活跃 <b>{activePages.length}</b></span><span><i className="legend-swatch free-swatch" />可复用 <b>{state.pages.filter((page) => page.state === 'free').length}</b></span><span>总分配 <b>{state.pages.length}</b></span></div></section>}

        {view === 'records' && <section className="module-view panel"><div className="module-title"><div className="panel-kicker">ACCEPT / REJECT LOG</div><h2>逐轮接受与拒绝记录</h2><p>回滚数量只统计本轮丢弃的草稿 token；预算不足的轮次整轮拒绝，提交与回滚均为 0。</p></div><div className="table-wrap"><table><thead><tr><th>轮次</th><th>提议</th><th>接受</th><th>拒绝</th><th>回滚</th><th>提交</th><th>所需 / 预算页</th><th>缓存占用</th><th>耗时</th></tr></thead><tbody>{state.records.length ? state.records.map((record) => <tr key={record.id} className={record.status === 'blocked' ? 'blocked-row' : ''}><td className="mono">R{String(record.id).padStart(2, '0')}{record.status === 'blocked' && <span className="blocked-tag">BLOCKED</span>}</td><td>{record.proposed}</td><td className="accepted-text">{record.accepted}</td><td className={record.rejected ? 'rejected-text' : ''}>{record.rejected}</td><td>{record.rolledBack}</td><td><strong>{record.committed}</strong></td><td className={record.requiredPages > record.budgetPages ? 'rejected-text' : ''}>{record.requiredPages} / {record.budgetPages}</td><td>{formatBytes(record.cacheBytes)}</td><td>{record.elapsedMs.toFixed(2)} ms</td></tr>) : <tr><td colSpan={9} className="empty-cell">暂无轮次记录</td></tr>}</tbody></table></div><div className="record-footer"><span>已完成 {state.records.length} 轮</span><span>整轮拒绝 {metrics.blocked} 次</span><span>累计接受 {metrics.accepted}</span><span>累计拒绝 {metrics.rejected}</span><span>净提交 {metrics.tokens} tokens</span></div></section>}

        {view === 'compare' && <section className="module-view panel">
          <div className="module-title compare-title"><div><div className="panel-kicker">THROUGHPUT / MEMORY</div><h2>不同草稿长度对比</h2><p>统一运行 20 轮，共享同一 {state.pageBudget} 页活跃预算，比较可完成提交量与活跃 KV Cache 上限。</p></div><label className="compare-control">当前长度<select value={comparisonLength} onChange={(event) => setComparisonLength(Number(event.target.value))}><option value={2}>2 tokens</option><option value={4}>4 tokens</option><option value={6}>6 tokens</option><option value={8}>8 tokens</option></select></label></div>
          <div className="compare-grid">{comparisonData.map((item) => <article className={'compare-card ' + (item.length === comparisonLength ? 'selected' : '')} key={item.length}><div className="compare-card-head"><strong>{item.length} <small>tokens</small></strong>{item.length === comparisonLength && <span>对照</span>}</div><div className="compare-stat"><span>可完成吞吐</span><strong>{item.throughput.toFixed(1)} <small>tok/s</small></strong></div><div className="bar-track"><span style={{ width: Math.max(4, item.throughput / Math.max(...comparisonData.map((row) => row.throughput)) * 100) + '%' }} /></div><div className="compare-details"><span>内存上限<strong>{formatBytes(item.peakCache)}</strong></span><span>净提交<strong>{item.tokens} tokens</strong></span><span>整轮拒绝<strong>{item.blocked} rounds</strong></span></div></article>)}</div>
          <div className="compare-footnote">每个配置使用相同的确定性验证序列；吞吐只计入预算允许完成的轮次，计时仅用于本地相对对照。</div>
          <div className="boundary-section">
            <div className="boundary-heading"><div className="panel-kicker">PAGE-BOUNDARY REJECTION</div><h3>拒绝发生在页边界前后</h3><p>页容量 {boundaryStudy.pageSize} · 预算 {boundaryStudy.budgetPages} 页 · 固定 12 轮，随后释放末尾页再运行一轮。</p></div>
            <div className="boundary-grid">{boundaryStudy.rows.map((row) => <article className="boundary-card" key={row.id}><div className="boundary-card-head"><strong>{row.label}</strong><span>{row.id === 'before' ? '边界前' : '边界后'}</span></div><div className="boundary-metrics"><div><span>可完成提交</span><strong>{row.committed}<small> tokens</small></strong></div><div><span>内存峰值</span><strong>{row.peakPages}<small> / {boundaryStudy.budgetPages} 页</small></strong></div><div><span>整轮拒绝</span><strong>{row.blockedRounds}<small> / 12 轮</small></strong></div></div><div className="boundary-resume"><span className="resume-label">释放末尾页（{row.releasedTokens} tokens）后：</span><span className={row.resumedStatus === 'committed' ? 'resume-ok' : 'resume-blocked'}>{row.resumedStatus === 'committed' ? '已恢复提交 +' + row.resumedCommitted : '仍被阻塞'}</span></div></article>)}</div>
            <div className="compare-footnote">边界前 = 首个被拒绝候选落在当前页最后一个槽位；边界后 = 落在下一页第一个槽位。两种情况都按整轮原子性判定，占用不越过预算。</div>
          </div>
        </section>}
      </main>
      <footer className="app-footer"><span><i className="footer-mark" />DECODE LAB <span className="footer-sep">/</span> 模拟运行数据</span><span>页大小 {state.pageSize} tokens <span className="footer-sep">·</span> {state.records.length} rounds</span></footer>
    </div>
  )
}
