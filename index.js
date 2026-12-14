import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export const name = 'automation-run-settings'
export const inject = ['tools', 'systemPrompt', 'schedule', 'agents', 'sessions', 'llm', 'permissionPresets', 'agentPresets', 'sessionController']
const store = path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'automation-run-settings.json')
const fields = { provider: 'provider', model: 'model', reasoning_effort: 'reasoningEffort', access_mode: 'accessPreset', agent_preset: 'agentPreset', run_mode: 'runMode' }
const keys = Object.values(fields)
function fail(message, status = 400) { throw Object.assign(new Error(message), { status }) }
function load() {
  try {
    const data = JSON.parse(fs.readFileSync(store, 'utf8'))
    if (data.version !== 1 || !data.tasks || Array.isArray(data.tasks) || typeof data.tasks !== 'object') fail('运行配置文件格式错误', 500)
    for (const [id, row] of Object.entries(data.tasks)) {
      if (row?.taskId !== id || !['reuse', 'fresh'].includes(row.runMode)) fail('任务配置损坏，已停止写入', 500)
    }
    return data.tasks
  } catch (e) { if (e.code !== 'ENOENT') throw e; return {} }
}
function persist(tasks) {
  const temp = `${store}.${randomUUID()}.tmp`
  fs.writeFileSync(temp, JSON.stringify({ version: 1, tasks, updatedAt: new Date().toISOString() }, null, 2), { flag: 'wx', flush: true })
  fs.renameSync(temp, store)
}
function nativeRun(task) {
  return { runMode: task.target.kind === 'new' ? 'fresh' : 'reuse', agentPreset: task.target.create?.agentPreset ?? null }
}
function settings(input, base = {}) {
  const out = {}
  for (const key of keys) {
    const v = Object.hasOwn(input, key) ? input[key] : base[key]
    if (v == null || v === '') continue
    if (typeof v !== 'string' || !v.trim()) fail(`无效配置项 ${key}`)
    out[key] = v.trim()
  }
  if (('provider' in input) !== ('model' in input) || !!out.provider !== !!out.model) fail('模型和提供方需要一起选择')
  if ((out.provider !== base.provider || out.model !== base.model) && !('reasoningEffort' in input)) delete out.reasoningEffort
  if (out.reasoningEffort && !out.model) fail('请先选择支持思考强度的模型')
  out.runMode ??= 'reuse'
  if (!['fresh', 'reuse'].includes(out.runMode)) fail('无效的运行方式')
  return out
}
async function directory(ctx) {
  const llm = ctx.get('llm'), permissions = ctx.get('permissionPresets'), presets = ctx.get('agentPresets')
  const warnings = []
  let groups = [], agentPresets = [], accessModes = []
  try {
    if (llm.listProviders) {
      groups = await Promise.all(llm.listProviders().map(async p => {
        const id = typeof p === 'string' ? p : p.id
        try {
          const models = []
          for (const model of await llm.listModels(id)) {
            try {
              const info = await llm.resolveModelInfo(id, model.id)
              models.push({ id: model.id, name: model.name, reasoning: info.reasoning })
            } catch { warnings.push(`模型能力读取失败 ${id}/${model.id}`) }
          }
          return { id, name: p.name || id, models }
        } catch { warnings.push(`模型目录读取失败 ${id}`); return null }
      }))
      groups = groups.filter(g => g?.models.length)
    } else groups = (await ctx.get('sessionController').modelCatalog()).groups
  } catch { warnings.push('模型服务不可用') }
  try {
    agentPresets = presets.remoteExportList ? (await presets.remoteExportList()).presets : await presets.list()
  } catch { warnings.push('Agent 预设读取失败') }
  try { accessModes = permissions.names.map(id => permissions.optionOf?.(id) ?? { value: id, name: id }) }
  catch { warnings.push('访问模式读取失败') }
  return { modelCatalog: { groups }, agentPresets, accessModes, defaultAccess: permissions?.defaultPreset, warnings }
}
function selection(row) {
  return { provider: row.provider, model: row.model, ...(row.reasoningEffort ? { reasoningEffort: row.reasoningEffort } : {}) }
}
async function validate(ctx, row) {
  const catalog = await directory(ctx)
  if (row.model) {
    const group = catalog.modelCatalog.groups.find(g => g.id === row.provider)
    const model = group?.models.find(m => m.id === row.model)
    if (!model) fail(`模型不可用 ${row.provider}/${row.model}`)
    if (row.reasoningEffort && !model.reasoning?.efforts?.some(e => e.id === row.reasoningEffort)) fail(`模型不支持 ${row.reasoningEffort}`)
    await ctx.get('llm').resolveCallConfig(selection(row))
  }
  if (row.agentPreset && !catalog.agentPresets.some(p => p.id === row.agentPreset && !p.broken)) fail(`Agent 预设不可用 ${row.agentPreset}`)
  if (row.accessPreset && !catalog.accessModes.some(p => p.value === row.accessPreset)) fail(`访问模式不可用 ${row.accessPreset}`)
}
function verify(ctx, agent, row) {
  if (!agent) fail('任务会话未激活', 503)
  if (row.model) {
    const current = agent.model.current()
    if (!current || Object.entries(selection(row)).some(([k, v]) => current[k] !== v)) fail('模型或思考强度未生效', 409)
  }
  if (row.accessPreset && ctx.get('permissionPresets').current(agent.session) !== row.accessPreset) fail('访问模式未生效', 409)
  if (row.agentPreset && ctx.get('agentPresets').presetForSession(agent.session) !== row.agentPreset) fail('Agent 预设未生效', 409)
}
async function runner(ctx, row) {
  await validate(ctx, row)
  const { sessionId } = await ctx.get('sessionController').create({ ...(row.cwd && { cwd: row.cwd }), ...(row.agentPreset && { agentPreset: row.agentPreset }) })
  const agent = sessionId && ctx.get('agents').get(sessionId)
  if (!agent || agent.session.id !== sessionId) fail('新会话未激活，原任务未变更', 503)
  if (row.model) agent.model.select(selection(row))
  if (row.accessPreset) ctx.get('permissionPresets').set(agent.session, row.accessPreset)
  verify(ctx, agent, row)
  if (row.cwd) await ctx.get('workspaceRegistry')?.resolveByPath(row.cwd)?.attachSession(sessionId)
  await ctx.get('sessionTitle')?.rename(agent.session, row.title)
  if (!await ctx.get('sessions').flush(agent.session)) fail('会话配置未持久化', 503)
  return sessionId
}
function send(res, status, value) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(value))
}
async function body(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) fail('需要 JSON 请求', 415)
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > 262144) fail('请求过大', 413)
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()) } catch { fail('无效 JSON') }
}
const text = { type: 'string' }
const output = { schema: { type: 'object', additionalProperties: true, properties: {} }, render: (_, value) => [{ type: 'text', text: JSON.stringify(value) }] }
const params = { provider: text, model: text, reasoning_effort: text, agent_preset: text, access_mode: text, run_mode: { type: 'string', enum: ['reuse', 'fresh'] } }
function taskParams(args) { return Object.fromEntries(Object.entries(fields).filter(([k]) => args[k] !== undefined).map(([k, v]) => [v, args[k]])) }
function authorize(ctx, exec, access) {
  const session = exec.agent.session
  const modes = ctx.get('permissionPresets')
  const current = modes.current(session)
  if (access === current || access === 'read-only') return
  const source = modes.resolve(current), dest = modes.resolve(access)
  const rank = ['read-only', 'workspace-write', 'danger-full-access']
  if (!source || !dest || current === 'auto' || access === 'auto' || !rank.includes(dest.sandbox) || rank.indexOf(dest.sandbox) > rank.indexOf(source.sandbox) || (dest.approval === 'never' && source.approval !== 'never')) fail('请在自动化运行设置页确认权限变更', 403)
}
export function apply(ctx) {
  let rows = load(), tail = Promise.resolve(), stopped = false
  const problems = new Map(), schedule = ctx.get('schedule')
  const manualRotation = new Set()
  function serial(work) {
    const result = tail.then(() => { if (stopped) fail('插件已停用'); return work() })
    tail = result.catch(() => {})
    return result
  }
  function save(id, row) {
    const next = { ...rows }
    if (row) next[id] = { ...row, updatedAt: new Date().toISOString() }
    else delete next[id]
    persist(next)
    rows = next
    problems.delete(id)
  }
  function owned(task, row) { return task.target.kind === 'session' && task.target.sessionId === row.runnerSessionId }
  function display(task) {
    const row = rows[task.id]
    if (!row) return nativeRun(task)
    const problem = !owned(task, row) ? '原生任务已更换目标。重新保存以接管，或清除旧设置。' : problems.get(task.id)
    return { ...row, title: task.title, ...(problem && { problem }) }
  }
  async function page() {
    const [tasks, catalog] = await Promise.all([schedule.catalog(), directory(ctx)])
    return { ...catalog, tasks: tasks.map(t => ({ id: t.id, title: t.title, status: t.status, scheduledAt: t.scheduledAt, updatedAt: t.updatedAt ?? null, targetKind: t.target.kind, targetSessionId: t.target.sessionId, nativeRun: nativeRun(t) })), runs: Object.fromEntries(tasks.filter(t => rows[t.id]).map(t => [t.id, display(t)])) }
  }
  async function pin(task, target, exec) {
    if (stopped) fail('插件已停用')
    const result = await schedule.edit({ id: task.id, action: 'update', expectedUpdatedAt: task.updatedAt ?? null, patch: { target } }, exec?.agent.session.id, exec?.signal)
    if (!result?.kind) fail(result?.code === 'schedule_conflict' ? '任务已更新，请刷新后重试' : '任务目标更新失败', 409)
    return result
  }
  async function configure(id, patch, revision, reset, exec) {
    if (!id) fail('缺少任务 ID')
    const task = await schedule.view({ id })
    if (!task?.kind) fail('任务不存在', 404)
    const read = () => ({ ok: true, task, run: display(task) })
    if (!reset && !Object.keys(patch).length) return read()
    if (revision !== undefined && revision !== (task.updatedAt ?? null)) fail('任务已更新，请刷新后重试', 409)
    const previous = rows[id], bound = previous && owned(task, previous)
    if (task.executionActive) fail('任务正在执行，请结束后再修改', 409)
    if (reset) {
      if (!previous) return read()
      const target = previous.original ?? { kind: previous.runMode === 'fresh' ? 'new' : 'new_once', create: previous.cwd ? { cwd: previous.cwd } : {} }
      const applied = bound ? await pin(task, target, exec) : task
      save(id, null)
      return { ok: true, task: applied, run: nativeRun(applied) }
    }
    const base = bound ? previous : nativeRun(task)
    const run = settings(patch, base)
    if ((!previous || bound) && !problems.has(id) && keys.every(k => run[k] === (base[k] ?? undefined))) return read()
    if (exec) authorize(ctx, exec, run.accessPreset ?? ctx.get('permissionPresets').defaultPreset)
    let cwd = bound ? previous.cwd : task.target.create?.cwd
    if (!bound && task.target.kind === 'session') {
      const sid = task.target.sessionId
      const header = ctx.get('agents').get(sid)?.session.header ?? (await ctx.get('sessionPersistence').stat(sid))?.header
      if (!header) fail('无法确定原会话工作区', 409)
      cwd = header.cwd
    }
    const original = bound ? previous.original : task.target.kind === 'session' ? task.target : { kind: task.target.kind, create: task.target.create ?? {} }
    const row = { ...run, taskId: id, title: task.title, cwd, original }
    row.runnerSessionId = await runner(ctx, row)
    const applied = await pin(task, { kind: 'session', sessionId: row.runnerSessionId }, exec)
    save(id, row)
    return { ok: true, task: applied, run: display(applied) }
  }
  function tool(name, description, properties, required, execute) {
    ctx.tools.register({ name, description, parameters: { type: 'object', properties, required, additionalProperties: false }, output,
      async execute(args, exec) {
        if (!exec?.agent || exec.agent.session.header?.delegationDepth > 0 || exec.agent.session.header?.origin === 'subagent') fail('仅主会话可管理自动化任务', 403)
        return execute(args, exec)
      } })
  }
  ctx.systemPrompt.section({ name: 'tool:automation-run-settings', order: 80, text: () => 'Only change automation settings at explicit user request. Use automation_modes to discover model and preset IDs, automation_task_create for custom schedules and automation_task_configure for existing tasks.' })
  tool('automation_modes', 'List models, reasoning effort IDs, access modes and agent presets for automation.', {}, [], async () => {
    const { modelCatalog, agentPresets, accessModes, warnings } = await directory(ctx)
    return { providers: modelCatalog.groups.map(g => g.id), models: modelCatalog.groups.flatMap(g => g.models.map(m => ({ provider: g.id, model: m.id, efforts: m.reasoning?.efforts?.map(e => e.id) ?? [] }))), accessModes: accessModes.map(p => p.value), agentPresets: agentPresets.filter(p => !p.broken).map(p => p.id), warnings }
  })
  tool('automation_task_configure', 'ID alone reads without writes. Changes move future deliveries to a task-owned conversation. Use reset to restore the original destination.', { id: text, ...params, reset: { type: 'boolean' }, expectedUpdatedAt: text }, ['id'], (args, exec) => {
    const patch = taskParams(args)
    if (args.reset && Object.keys(patch).length) fail('清除设置时不能同时指定运行参数')
    return serial(() => configure(args.id, patch, args.expectedUpdatedAt, args.reset, exec))
  })
  tool('automation_task_create', 'Create a scheduled task with a model, effort, permission and agent preset. RRULE requires DTSTART and RRULE lines. fresh rotates on delivery, reuse keeps context.', { title: text, prompt: text, rrule: text, workspace: text, ...params }, ['title', 'prompt', 'rrule'], (args, exec) => serial(async () => {
    const row = { ...settings(taskParams(args)), title: args.title, cwd: args.workspace ?? exec.agent.session.header.cwd }
    authorize(ctx, exec, row.accessPreset ?? ctx.get('permissionPresets').defaultPreset)
    row.runnerSessionId = await runner(ctx, row)
    const task = await schedule.create({ title: args.title, prompt: args.prompt, timing: { kind: 'rrule', rrule: args.rrule }, target: { kind: 'session', sessionId: row.runnerSessionId } }, exec.agent.session.id, exec.signal)
    if (!task?.id) fail('任务创建失败')
    save(task.id, { ...row, taskId: task.id })
    return { ok: true, task, run: display(task) }
  }))
  const prefix = '/automation-run-settings'
  ctx.inject(['webServer', 'connection', 'connection.authentication'], web => web.effect(() => web.webServer.register({ kind: 'prefix', path: prefix,
    async handler(req, res) {
      try {
        const connection = web.connection
        if (!connection?.admit) fail('连接服务不可用', 503)
        const admission = connection.admit(req)
        if (admission.peer?.principal.kind !== 'owner') fail('请使用 DSH 本机账户', admission.rejection ?? 403)
        const route = new URL(req.url, 'http://localhost').pathname.slice(prefix.length)
        if (req.method === 'GET' && route === '/state') return send(res, 200, await page())
        if (req.method !== 'POST' || !['/configure', '/reset'].includes(route)) fail('未找到操作', 404)
        const input = await body(req)
        if (!input || !Object.hasOwn(input, 'expectedUpdatedAt')) fail('请刷新设置页后再保存', 409)
        const patch = Object.fromEntries(keys.filter(k => Object.hasOwn(input, k)).map(k => [k, input[k]]))
        const result = await serial(() => configure(input.taskId, patch, input.expectedUpdatedAt, route === '/reset'))
        send(res, 200, { ok: true, run: result.run, state: await page() })
      } catch (e) { send(res, e.status ?? 500, { error: e.message }) }
    } }), 'automation settings'))

  // The resolver also runs during recovery. Never block restoration of a queued message.
  ctx.on('schedule/resolve-agent', async (id, next) => {
    const agent = await next()
    const row = Object.values(rows).find(r => r.runnerSessionId === id)
    if (!row) return agent
    const task = await schedule.view({ id: row.taskId })
    if (!task?.kind || !owned(task, row)) return agent
    const last = task.lastDelivery
    if (row.runMode === 'fresh' && last?.targetSessionId === id && ![...agent.inbox.nextTurn, ...agent.inbox.nextStep].some(m => m.id === last.messageId)) {
      if (task.status !== 'active') manualRotation.add(task.id)
      wake()
      fail('等待切换新会话', 409)
    }
    try { verify(ctx, agent, row) } catch (e) { problems.set(task.id, e.message); throw e }
    return agent
  })
  async function reconcile() {
    for (const row of Object.values(rows)) {
      if (stopped || row.runMode !== 'fresh') continue
      try {
        const task = await schedule.view({ id: row.taskId })
        if (!task?.kind || !owned(task, row) || task.lastDelivery?.targetSessionId !== row.runnerSessionId || task.executionActive) continue
        if (task.status !== 'active' && !manualRotation.has(task.id)) continue
        const next = { ...row, title: task.title }
        next.runnerSessionId = await runner(ctx, next)
        await pin(task, { kind: 'session', sessionId: next.runnerSessionId })
        save(task.id, next)
        manualRotation.delete(task.id)
      } catch (e) {
        problems.set(row.taskId, `新会话切换失败，等待重试。${e.message}`)
        ctx.logger?.warn?.(`automation rotation ${row.taskId}: ${e.message}`)
      }
    }
  }
  let timer
  function wake() {
    if (stopped || timer || !Object.values(rows).some(r => r.runMode === 'fresh')) return
    timer = setTimeout(() => { timer = null; void serial(reconcile).catch(e => ctx.logger?.warn?.(e.message)) }, 250)
    timer.unref?.()
  }
  ctx.on('schedule/changed', wake)
  ctx.effect(() => {
    const retry = setInterval(wake, 30000)
    retry.unref?.()
    wake()
    return () => { stopped = true; clearTimeout(timer); clearInterval(retry); return tail }
  }, 'automation rotation')
}
