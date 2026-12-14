/**
 * Automation run settings — give every scheduled task its own model, reasoning
 * effort, access mode, agent preset and run mode.
 *
 * The schedule service stores a strict task row that only carries `cwd` and
 * `agentPreset`, so this plugin keeps its settings in a side file and binds the
 * task to a runner Session it creates itself: the model and access mode are
 * written into that Session before the first delivery, and the task target is
 * pinned to it. "A new conversation every run" is implemented by rotating the
 * runner after each delivery.
 *
 * The Host half also serves the small JSON API behind the plugin's management
 * page ("Automation run settings" in the sidebar). That page edits the same
 * side file through the same runner logic as the tools.
 *
 * Every call goes through public Cordis services:
 *   ctx.sessionController.create -> ctx.agents.get().model.select
 *   -> ctx.permissionPresets.set -> ctx.schedule.edit
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const name = 'automation-run-settings'

export const inject = ['tools', 'systemPrompt']

const STORE = path.join(
  process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'),
  'automation-run-settings.json',
)

const GUIDANCE = [
  'Running an automation task with a chosen model, reasoning effort, access mode or agent preset:',
  'use automation_task_create / automation_task_configure instead of schedule_create. Those tools create the',
  'task-owned conversation, write the model and access mode into it, and pin the task to it. Only the user may',
  'ask for these settings; never change an existing task\'s run settings on your own.',
].join(' ')

/** UI route prefix served by the Host half. */
const ROUTE_PREFIX = '/automation-run-settings'

/** Largest JSON body the settings route accepts. */
const MAX_BODY_BYTES = 256 * 1024

function readState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE, 'utf8'))
    if (parsed && typeof parsed === 'object' && parsed.tasks && typeof parsed.tasks === 'object') return parsed
  } catch {
    // Missing or malformed side file: start empty; the schedule tasks themselves are untouched.
  }
  return { version: 1, tasks: {} }
}

function writeState(state) {
  const temporary = `${STORE}.tmp`
  fs.writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  fs.renameSync(temporary, STORE)
}

function normalizeRun(input, previous) {
  const run = { ...(previous ?? {}) }
  for (const key of ['provider', 'model', 'reasoningEffort', 'accessPreset', 'agentPreset']) {
    const value = input?.[key]
    if (value === undefined) continue
    if (value === null || value === '') delete run[key]
    else run[key] = String(value)
  }
  return run
}

function view(row) {
  return {
    taskId: row.taskId,
    title: row.title,
    provider: row.provider ?? null,
    model: row.model ?? null,
    reasoningEffort: row.reasoningEffort ?? null,
    accessPreset: row.accessPreset ?? null,
    agentPreset: row.agentPreset ?? null,
    runMode: row.runMode ?? 'reuse',
    runnerSessionId: row.runnerSessionId ?? null,
    cwd: row.cwd ?? null,
  }
}

/**
 * Create the conversation a task runs in and stamp its run settings into it.
 * @param ctx - plugin Context resolving the host services.
 * @param row - settings row (title, cwd, preset, model, effort, access).
 * @returns the new Session id.
 */
async function createRunner(ctx, row) {
  const controller = ctx.get('sessionController')
  if (controller === undefined) throw new Error('automation-run-settings: no session controller in this composition')
  const created = await controller.create({
    ...(row.cwd === undefined ? {} : { cwd: row.cwd }),
    ...(row.agentPreset === undefined ? {} : { agentPreset: row.agentPreset }),
  })
  const sessionId = created?.sessionId ?? created
  if (typeof sessionId !== 'string' || sessionId === '') throw new Error('automation-run-settings: session creation returned no id')

  const agent = ctx.get('agents')?.get(sessionId)
  if (agent !== undefined && row.provider !== undefined && row.model !== undefined) {
    agent.model.select({
      provider: row.provider,
      model: row.model,
      ...(row.reasoningEffort === undefined ? {} : { reasoningEffort: row.reasoningEffort }),
    })
  }
  if (agent !== undefined && row.accessPreset !== undefined) {
    const permissions = ctx.get('permissionPresets')
    if (permissions !== undefined) permissions.set(agent.session, row.accessPreset)
  }
  if (agent !== undefined && row.title !== undefined) {
    // rename() takes the live Session object, not its id.
    await ctx.get('sessionTitle')?.rename(agent.session, row.title)
  }
  return sessionId
}

async function idle(agent, milliseconds) {
  if (agent?.whenIdle === undefined) return
  await Promise.race([
    agent.whenIdle(),
    new Promise(resolve => setTimeout(resolve, milliseconds)),
  ])
}

function catalogOf(ctx) {
  const llm = ctx.get('llm')
  const providers = []
  try {
    for (const provider of llm?.listProviders?.() ?? []) {
      if (typeof provider === 'string') providers.push(provider)
      else if (provider?.id) providers.push(String(provider.id))
    }
  } catch {
    // A provider that cannot enumerate is simply absent from the guidance.
  }
  const accessModes = []
  try {
    for (const preset of ctx.get('permissionPresets')?.names ?? []) accessModes.push(String(preset))
  } catch {
    // optional
  }
  const agentPresets = []
  try {
    for (const preset of ctx.get('agentPresets')?.list?.() ?? []) {
      if (typeof preset === 'string') agentPresets.push(preset)
      else if (preset?.id) agentPresets.push(String(preset.id))
    }
  } catch {
    // optional
  }
  return { providers, accessModes, agentPresets }
}

/** One task as the settings page lists it. */
function taskSummary(task) {
  return {
    id: String(task.id),
    title: typeof task.title === 'string' && task.title !== '' ? task.title : String(task.prompt ?? task.id).slice(0, 60),
    prompt: typeof task.prompt === 'string' ? task.prompt : '',
    status: task.status ?? 'active',
    kind: task.kind ?? null,
    scheduledAt: task.scheduledAt ?? null,
    updatedAt: task.updatedAt ?? null,
    targetKind: task.target?.kind ?? null,
    targetSessionId: task.target?.sessionId ?? null,
  }
}

/**
 * Build the page's complete read model.
 * @param ctx - plugin Context resolving schedule, session, permission and preset services.
 * @param state - current side-file state.
 * @returns tasks, stored runs, and the selectable catalogs.
 */
async function uiState(ctx, state) {
  const schedule = ctx.get('schedule')
  let tasks = []
  if (schedule !== undefined) {
    try { tasks = await schedule.catalog() } catch { tasks = [] }
  }
  const controller = ctx.get('sessionController')
  let modelCatalog = null
  if (controller !== undefined && typeof controller.modelCatalog === 'function') {
    try { modelCatalog = await controller.modelCatalog() } catch { modelCatalog = null }
  }
  const permissions = ctx.get('permissionPresets')
  let accessModes = []
  let defaultAccess = null
  if (permissions !== undefined) {
    try {
      defaultAccess = permissions.defaultPreset ?? null
      accessModes = permissions.names.map(name => {
        const option = permissions.optionOf(name)
        return { value: option.value, name: option.name ?? option.value, description: option.description ?? '' }
      })
    } catch {
      accessModes = []
    }
  }
  const presets = ctx.get('agentPresets')
  let agentPresets = []
  if (presets !== undefined) {
    try {
      const roster = typeof presets.remoteExportList === 'function'
        ? await presets.remoteExportList()
        : { presets: await presets.list() }
      agentPresets = (roster?.presets ?? []).map(preset => ({
        id: preset.id,
        name: preset.name ?? preset.id,
        description: preset.description ?? '',
        isDefault: preset.isDefault === true,
        broken: preset.broken ?? null,
      }))
    } catch {
      agentPresets = []
    }
  }
  const runs = {}
  for (const task of tasks) {
    const row = state.tasks[task.id]
    if (row !== undefined) runs[task.id] = view(row)
  }
  return {
    tasks: tasks.map(taskSummary),
    runs,
    modelCatalog,
    accessModes,
    defaultAccess,
    agentPresets,
  }
}

/** Turn one page save into a pinned runner Session and a stored settings row. */
async function configureTask(ctx, state, input) {
  const taskId = typeof input?.taskId === 'string' ? input.taskId : ''
  if (taskId === '') throw Object.assign(new Error('taskId is required'), { status: 400 })
  const schedule = ctx.get('schedule')
  if (schedule === undefined) throw Object.assign(new Error('the schedule service is unavailable'), { status: 503 })
  const current = await schedule.view({ id: taskId })
  if (current === undefined || !('kind' in current)) throw Object.assign(new Error('task not found'), { status: 404 })

  const text = (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
  const provider = text(input.provider)
  const model = text(input.model)
  const reasoningEffort = text(input.reasoningEffort)
  const accessPreset = text(input.accessPreset)
  const agentPreset = text(input.agentPreset)
  if (input.runMode !== undefined && input.runMode !== 'reuse' && input.runMode !== 'fresh') {
    throw Object.assign(new Error('runMode must be "reuse" or "fresh"'), { status: 400 })
  }
  const runMode = input.runMode === 'fresh' ? 'fresh' : 'reuse'

  if ((provider === undefined) !== (model === undefined)) {
    throw Object.assign(new Error('provider and model must be given together'), { status: 400 })
  }
  if (provider !== undefined && model !== undefined) {
    const llm = ctx.get('llm')
    if (llm !== undefined && typeof llm.resolveModelInfo === 'function') {
      let info
      try {
        info = await llm.resolveModelInfo(provider, model)
      } catch (error) {
        throw Object.assign(new Error(`cannot use ${provider}/${model}: ${error?.message ?? error}`), { status: 400 })
      }
      const efforts = info?.reasoning?.efforts ?? []
      if (reasoningEffort !== undefined && !efforts.some(effort => effort.id === reasoningEffort)) {
        const available = efforts.map(effort => effort.id).join(', ')
        throw Object.assign(
          new Error(`model ${provider}/${model} does not offer reasoning effort "${reasoningEffort}"${available === '' ? '' : `; available: ${available}`}`),
          { status: 400 },
        )
      }
    }
  } else if (reasoningEffort !== undefined) {
    throw Object.assign(new Error('a reasoning effort requires a model'), { status: 400 })
  }
  if (accessPreset !== undefined) {
    const permissions = ctx.get('permissionPresets')
    const names = permissions?.names ?? []
    if (names.length > 0 && !names.includes(accessPreset)) {
      throw Object.assign(new Error(`unknown access mode "${accessPreset}"; available: ${names.join(', ')}`), { status: 400 })
    }
  }
  if (agentPreset !== undefined) {
    const presets = ctx.get('agentPresets')
    let known = []
    try {
      known = (await presets?.list?.() ?? []).map(preset => preset.id)
    } catch {
      known = []
    }
    if (known.length > 0 && !known.includes(agentPreset)) {
      throw Object.assign(new Error(`unknown agent preset "${agentPreset}"; available: ${known.join(', ')}`), { status: 400 })
    }
  }

  const previous = state.tasks[taskId]
  const allDefault = provider === undefined && model === undefined && reasoningEffort === undefined
    && accessPreset === undefined && agentPreset === undefined
  // A task this plugin has never managed, saved with every field at its default,
  // must keep its original target: saving defaults is not a request to adopt it.
  if (previous === undefined && allDefault && runMode === 'reuse') {
    return view({ taskId, title: current.title, runMode })
  }
  const changed = previous === undefined
    || previous.provider !== provider
    || previous.model !== model
    || previous.reasoningEffort !== reasoningEffort
    || previous.accessPreset !== accessPreset
    || previous.agentPreset !== agentPreset
    || (previous.runMode ?? 'reuse') !== runMode
  if (!changed && previous !== undefined) return view(previous)

  const row = {
    taskId,
    title: current.title,
    ...(provider === undefined ? {} : { provider, model }),
    ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
    ...(accessPreset === undefined ? {} : { accessPreset }),
    ...(agentPreset === undefined ? {} : { agentPreset }),
    runMode,
  }
  const cwd = cwdFor(ctx, previous, current)
  if (cwd !== undefined) row.cwd = cwd

  const runner = await createRunner(ctx, row)
  const applied = await schedule.edit({
    id: taskId,
    action: 'update',
    patch: { target: { kind: 'session', sessionId: runner } },
    ...(current.updatedAt === undefined ? {} : { expectedUpdatedAt: current.updatedAt }),
  })
  if (applied !== undefined && typeof applied === 'object' && 'code' in applied) {
    throw Object.assign(
      new Error(applied.code === 'schedule_conflict'
        ? 'the task changed while saving; refresh and try again'
        : 'task not found'),
      { status: applied.code === 'schedule_conflict' ? 409 : 404 },
    )
  }
  row.runnerSessionId = runner
  row.updatedAt = new Date().toISOString()
  state.tasks[taskId] = row
  state.updatedAt = row.updatedAt
  writeState(state)
  return view(row)
}

/**
 * Resolve the working directory a new runner should open in.
 * @param ctx - plugin Context.
 * @param previous - stored settings row, when one exists.
 * @param current - current schedule record.
 * @returns the task's directory, or undefined to accept the Host default.
 */
function cwdFor(ctx, previous, current) {
  if (previous?.cwd !== undefined) return previous.cwd
  if (current?.target?.create?.cwd !== undefined) return current.target.create.cwd
  if (current?.target?.kind === 'session' && typeof current.target.sessionId === 'string') {
    try {
      return ctx.get('agents')?.get(current.target.sessionId)?.session?.header?.cwd
    } catch {
      return undefined
    }
  }
  return undefined
}

/**
 * Drop one task's stored settings and move it to a fresh conversation that
 * carries the Host defaults, so "default" is what the task actually runs with.
 */
async function resetTask(ctx, state, input) {
  const taskId = typeof input?.taskId === 'string' ? input.taskId : ''
  if (taskId === '') throw Object.assign(new Error('taskId is required'), { status: 400 })
  const schedule = ctx.get('schedule')
  if (schedule === undefined) throw Object.assign(new Error('the schedule service is unavailable'), { status: 503 })
  const current = await schedule.view({ id: taskId })
  if (current === undefined || !('kind' in current)) throw Object.assign(new Error('task not found'), { status: 404 })
  const previous = state.tasks[taskId]
  if (previous === undefined) return
  const base = { taskId, title: current.title }
  const cwd = cwdFor(ctx, previous, current)
  if (cwd !== undefined) base.cwd = cwd
  const runner = await createRunner(ctx, base)
  const applied = await schedule.edit({
    id: taskId,
    action: 'update',
    patch: { target: { kind: 'session', sessionId: runner } },
    ...(current.updatedAt === undefined ? {} : { expectedUpdatedAt: current.updatedAt }),
  })
  if (applied !== undefined && typeof applied === 'object' && 'code' in applied) {
    throw Object.assign(
      new Error(applied.code === 'schedule_conflict'
        ? 'the task changed while clearing settings; refresh and try again'
        : 'task not found'),
      { status: applied.code === 'schedule_conflict' ? 409 : 404 },
    )
  }
  delete state.tasks[taskId]
  state.updatedAt = new Date().toISOString()
  writeState(state)
}

/** Write one JSON response for the settings API. */
function sendJson(res, status, value) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(value))
}

/** Read one bounded JSON request body. */
function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('request body is too large'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (raw === '') { resolve({}); return }
      try { resolve(JSON.parse(raw)) } catch { reject(Object.assign(new Error('request body is not valid JSON'), { status: 400 })) }
    })
    req.on('error', (error) => reject(Object.assign(error, { status: 400 })))
  })
}

const RUN_OUTPUT = {
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    task: { type: 'object', additionalProperties: true },
    run: { type: 'object', additionalProperties: true },
  },
  required: ['ok', 'task', 'run'],
}

const MODES_OUTPUT = {
  type: 'object',
  properties: {
    providers: { type: 'array', items: { type: 'string' } },
    accessModes: { type: 'array', items: { type: 'string' } },
    agentPresets: { type: 'array', items: { type: 'string' } },
  },
  required: ['providers', 'accessModes', 'agentPresets'],
}

/**
 * Apply the run-settings capability to one Host.
 * @param ctx - Context owning the tool and system-prompt registries.
 */
export function apply(ctx) {
  const state = readState()

  const save = (row) => {
    state.tasks[row.taskId] = row
    state.updatedAt = new Date().toISOString()
    writeState(state)
  }

  const caller = exec => exec?.agent

  const ensureAccess = (input) => {
    const mode = input?.access_mode
    if (mode === undefined || mode === null || mode === '') return undefined
    const names = ctx.get('permissionPresets')?.names ?? []
    if (names.length > 0 && !names.includes(String(mode))) {
      throw new Error(`unknown access mode "${mode}"; available: ${names.join(', ')}`)
    }
    return String(mode)
  }

  const checkRoute = (input) => {
    const { provider, model } = input ?? {}
    if ((provider === undefined) !== (model === undefined)) {
      throw new Error('provider and model must be given together')
    }
  }

  ctx.systemPrompt.section({
    name: 'tool:automation-run-settings',
    order: 80,
    text: ({ scope }) => (ctx.tools.get('automation_task_create', scope) !== undefined ? GUIDANCE : ''),
  })

  ctx.tools.register({
    name: 'automation_modes',
    description: 'List the model provider routes, access modes and agent presets a scheduled task can be given.',
    parameters: { type: 'object', properties: {} },
    output: {
      schema: {
        type: 'object',
        properties: {
          providers: { type: 'array', items: { type: 'string' } },
          accessModes: { type: 'array', items: { type: 'string' } },
          agentPresets: { type: 'array', items: { type: 'string' } },
        },
        required: ['providers', 'accessModes', 'agentPresets'],
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    isConcurrencySafe: () => true,
    execute() {
      return Promise.resolve(catalogOf(ctx))
    },
  })

  // Tools registered through ctx.tools.register take raw JSON Schema in
  // `parameters`; the per-property `required: true` DSL only exists in
  // defineTool() and must never reach the model, or providers reject the
  // whole request with "Invalid schema for function ...".
  ctx.tools.register({
    name: 'automation_task_create',
    description: 'Create a scheduled task that runs in its own conversation with the given model, reasoning effort, '
      + 'access mode and agent preset. Use this instead of schedule_create when the user names any of those.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Task name, at most 120 characters.' },
        prompt: { type: 'string', description: 'Instruction delivered at each occurrence.' },
        rrule: { type: 'string', description: 'One DTSTART line and one RRULE line.' },
        provider: { type: 'string', description: 'Model provider route id.' },
        model: { type: 'string', description: 'Model id inside that route.' },
        reasoning_effort: { type: 'string', description: 'Reasoning effort id announced by the model adapter, such as off, low, high or max.' },
        access_mode: { type: 'string', description: 'Permission preset id, such as read-only, workspace-write or danger-full-access.' },
        agent_preset: { type: 'string', description: 'Agent preset id for the created conversation; defaults to the Host default.' },
        run_mode: { type: 'string', enum: ['reuse', 'fresh'], description: 'reuse keeps one conversation; fresh creates a new one for every run.' },
        workspace: { type: 'string', description: 'Working directory for the created conversation; defaults to the caller Session directory.' },
      },
      required: ['title', 'prompt', 'rrule', 'provider', 'model'],
    },
    output: {
      schema: RUN_OUTPUT,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args, exec) {
      checkRoute(args)
      const agent = caller(exec)
      const accessPreset = ensureAccess(args)
      const row = {
        taskId: '',
        title: args.title,
        ...(args.workspace === undefined && agent?.session?.header?.cwd === undefined ? {} : { cwd: args.workspace ?? agent.session.header.cwd }),
        provider: args.provider,
        model: args.model,
        ...(args.reasoning_effort === undefined ? {} : { reasoningEffort: args.reasoning_effort }),
        ...(accessPreset === undefined ? {} : { accessPreset }),
        ...(args.agent_preset === undefined ? {} : { agentPreset: args.agent_preset }),
        runMode: args.run_mode ?? 'reuse',
      }
      const runner = await createRunner(ctx, row)
      const task = await ctx.get('schedule').create({
        title: args.title,
        prompt: args.prompt,
        timing: { kind: 'rrule', rrule: args.rrule },
        target: { kind: 'session', sessionId: runner },
      }, agent?.session?.id, exec?.signal)
      row.taskId = task.id
      row.runnerSessionId = runner
      row.updatedAt = new Date().toISOString()
      save(row)
      return { ok: true, task, run: view(row) }
    },
  })

  ctx.tools.register({
    name: 'automation_task_configure',
    description: 'Read or change one scheduled task\'s run settings (model, reasoning effort, access mode, agent preset, '
      + 'run mode). Changing model, effort, access mode or preset moves the task to a freshly created conversation.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Scheduled task id.' },
        provider: { type: 'string', description: 'New model provider route id.' },
        model: { type: 'string', description: 'New model id inside that route.' },
        reasoning_effort: { type: 'string', description: 'New reasoning effort id; omit to keep the current one.' },
        access_mode: { type: 'string', description: 'New permission preset id.' },
        agent_preset: { type: 'string', description: 'New agent preset id for the task conversation.' },
        run_mode: { type: 'string', enum: ['reuse', 'fresh'], description: 'reuse keeps one conversation; fresh creates a new one per run.' },
      },
      required: ['id'],
    },
    output: {
      schema: RUN_OUTPUT,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args, exec) {
      checkRoute(args)
      const schedule = ctx.get('schedule')
      const current = await schedule.view({ id: args.id })
      if (!('kind' in current)) return { ok: false, task: current, run: view({ taskId: args.id }) }

      const previous = state.tasks[args.id]
      const run = normalizeRun({
        provider: args.provider,
        model: args.model,
        reasoningEffort: args.reasoning_effort,
        accessPreset: ensureAccess(args),
        agentPreset: args.agent_preset,
      }, previous)
      const runMode = args.run_mode ?? previous?.runMode ?? 'reuse'
      const changed = previous === undefined
        || run.provider !== previous.provider || run.model !== previous.model
        || run.reasoningEffort !== previous.reasoningEffort || run.accessPreset !== previous.accessPreset
        || run.agentPreset !== previous.agentPreset

      const cwd = cwdFor(ctx, previous, current)
      const row = {
        ...run,
        taskId: args.id,
        title: current.title,
        ...(cwd === undefined ? {} : { cwd }),
        runMode,
        updatedAt: new Date().toISOString(),
      }
      if (changed) {
        const runner = await createRunner(ctx, row)
        row.runnerSessionId = runner
        const applied = await schedule.edit({
          id: args.id,
          action: 'update',
          patch: { target: { kind: 'session', sessionId: runner } },
        }, caller(exec)?.session?.id, exec?.signal)
        if (applied !== undefined && typeof applied === 'object' && 'code' in applied) {
          throw new Error(`cannot pin the task conversation: ${applied.code}`)
        }
      } else if (previous?.runnerSessionId !== undefined) {
        row.runnerSessionId = previous.runnerSessionId
      }
      save(row)
      let fresh = current
      try { fresh = await schedule.view({ id: args.id }) } catch { /* keep the earlier read */ }
      return { ok: true, task: fresh, run: view(row) }
    },
  })

  // The management page reads and writes the same side file through this small
  // JSON API. It is a prefix route on the browser HTTP carrier, guarded by the
  // same Host/Origin and browser-authentication check as other Web routes.
  // Mutations are serialized so two overlapping saves cannot create two runners.
  let mutationTail = Promise.resolve()
  const serialize = work => {
    const run = mutationTail.then(work, work)
    mutationTail = run.then(() => {}, () => {})
    return run
  }
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'prefix',
      path: ROUTE_PREFIX,
      handler: async (req, res) => {
        const connection = ctx.get('connection')
        if (typeof connection?.requestRejection === 'function') {
          const rejection = connection.requestRejection({ headers: req.headers })
          if (rejection !== undefined) {
            sendJson(res, rejection, { error: 'unauthorized' })
            return
          }
        }
        const url = new URL(req.url ?? '/', 'http://localhost')
        const route = url.pathname.slice(ROUTE_PREFIX.length) || '/'
        try {
          if (req.method === 'GET' && route === '/state') {
            sendJson(res, 200, await uiState(ctx, state))
            return
          }
          if (req.method === 'POST' && route === '/configure') {
            const body = await readJson(req)
            const run = await serialize(() => configureTask(ctx, state, body))
            sendJson(res, 200, { ok: true, run, state: await uiState(ctx, state) })
            return
          }
          if (req.method === 'POST' && route === '/reset') {
            const body = await readJson(req)
            await serialize(() => resetTask(ctx, state, body))
            sendJson(res, 200, { ok: true, state: await uiState(ctx, state) })
            return
          }
          sendJson(res, 404, { error: 'not found' })
        } catch (error) {
          sendJson(res, error?.status ?? 500, { error: error?.message ?? String(error) })
        }
      },
    }), 'automation-run-settings: settings routes')
  })

  const rotating = new Set()
  const rotate = async (taskId) => {
    if (rotating.has(taskId)) return
    const row = state.tasks[taskId]
    if (row === undefined || row.runMode !== 'fresh') return
    rotating.add(taskId)
    try {
      const schedule = ctx.get('schedule')
      const agent = row.runnerSessionId === undefined ? undefined : ctx.get('agents')?.get(row.runnerSessionId)
      await idle(agent, 180_000)
      const next = await createRunner(ctx, row)
      const applied = await schedule.edit({ id: taskId, action: 'update', patch: { target: { kind: 'session', sessionId: next } } })
      if (applied !== undefined && typeof applied === 'object' && 'code' in applied) {
        throw new Error(`schedule.edit returned ${applied.code}`)
      }
      state.tasks[taskId] = { ...state.tasks[taskId], runnerSessionId: next, updatedAt: new Date().toISOString() }
      writeState(state)
    } catch (error) {
      ctx.logger?.warn?.(`automation-run-settings: rotation for ${taskId} failed: ${error?.message ?? error}`)
    } finally {
      rotating.delete(taskId)
    }
  }

  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'user/message') return
    if (event?.data?.source?.kind !== 'schedule') return
    for (const row of Object.values(state.tasks)) {
      if (row.runnerSessionId === session.id) void rotate(row.taskId)
    }
  })

  // Catch up after downtime: a `fresh` task whose last delivery already landed in its current runner.
  const catchUp = async () => {
    try {
      const schedule = ctx.get('schedule')
      const tasks = await schedule.catalog()
      for (const row of Object.values(state.tasks)) {
        if (row.runMode !== 'fresh' || row.runnerSessionId === undefined) continue
        const task = tasks.find(item => item.id === row.taskId)
        if (task === undefined) continue
        if (task.lastDelivery?.targetSessionId === row.runnerSessionId) await rotate(row.taskId)
      }
    } catch (error) {
      ctx.logger?.warn?.(`automation-run-settings: catch-up failed: ${error?.message ?? error}`)
    }
  }
  ctx.effect(() => {
    const timer = setTimeout(() => { void catchUp() }, 8_000)
    timer.unref?.()
    return () => clearTimeout(timer)
  }, 'automation-run-settings: catch-up')
}
