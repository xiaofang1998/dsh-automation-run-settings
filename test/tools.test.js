import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const settings = {
  provider: 'p', model: 'm', reasoning_effort: 'high',
  access_mode: 'read-only', agent_preset: 'standard', run_mode: 'reuse',
}
const request = {
  title: 'Daily report', prompt: 'Prepare report',
  rrule: 'DTSTART:20300101T080000Z\nRRULE:FREQ=DAILY', ...settings,
}

async function fixture(t, { missingAgent = false } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'automation-run-settings-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    fs.rmSync(home, { recursive: true, force: true })
  })
  const { apply } = await import(`../index.js?home=${encodeURIComponent(home)}`)
  const tools = new Map()
  const runners = []
  const events = {}, disposers = []
  const writes = []
  const task = { id: 'task', kind: 'rrule', title: request.title, target: { kind: 'new' } }
  const session = { id: 'runner', header: { cwd: home }, access: 'workspace-write' }
  const model = { current() { return this.value }, select(value) { this.value = value } }
  const info = { id: 'm', reasoning: { efforts: [{ id: 'high' }] } }
  const services = {
    schedule: {
      async view({ id }) { return id === task.id ? task : { code: 'schedule_not_found' } },
      async create(input) { writes.push(input); return Object.assign(task, input) },
      async edit({ patch }) { writes.push(patch); return Object.assign(task, patch) },
    },
    sessionController: {
      async modelCatalog() { return { groups: [{ id: 'p', models: [info] }] } },
      async create(options) { runners.push(options); return { sessionId: session.id } },
    },
    agentPresets: { presetForSession: () => runners.at(-1)?.agentPreset, async remoteExportList() { return { presets: [{ id: 'standard' }] } } },
    permissionPresets: {
      names: ['read-only', 'workspace-write'],
      resolve(name) { return this.names.includes(name) ? name : undefined },
      current: target => target.access,
      set(target, value) { target.access = value },
    },
    agents: { get: id => !missingAgent && id === session.id ? { session, model } : undefined },
    sessions: { async flush() { return true } },
    llm: { listProviders: () => [{id:'p'}], listModels: async () => [{id:'m'}], resolveModelInfo: async () => info, async resolveCallConfig(config) { return config } },
  }
  const ctx = {
    get: name => services[name], tools: { register: tool => tools.set(tool.name, tool) },
    systemPrompt: { section() {} }, inject() {}, on(k, fn) { events[k] = fn }, effect(fn) { disposers.push(fn()) },
  }
  const stop = async () => { for (const dispose of disposers.splice(0)) await dispose() }
  t.after(stop)
  apply(ctx)
  const exec = { agent: { session: { id: 'caller', header: { cwd: home } } } }
  return {
    task, services, events, ctx, stop, restart: async () => { await stop(); apply(ctx) },
    modes: () => tools.get('automation_modes').execute({}, exec),
    home, runners, writes, model, session, store: path.join(home, 'automation-run-settings.json'),
    create: args => tools.get('automation_task_create').execute(args, exec),
    configure: args => tools.get('automation_task_configure').execute({ id: task.id, ...args }, exec),
  }
}

test('id-only configure leaves an unmanaged task and its target untouched', async t => {
  const f = await fixture(t)
  const result = await f.configure({})
  assert.equal(result.ok, true)
  assert.deepEqual(result.task.target, { kind: 'new' })
  assert.deepEqual(f.runners, [])
  assert.deepEqual(f.writes, [])
  assert.deepEqual(fs.readdirSync(f.home), [])
})

for (const [name, patch] of Object.entries({
  provider: { provider: 'unknown' }, model: { model: 'unknown' },
  effort: { reasoning_effort: 'low' }, access: { access_mode: 'unknown' },
  preset: { agent_preset: 'unknown' }, mode: { run_mode: 'unknown' },
})) {
  test(`create rejects invalid ${name} before creating a runner`, async t => {
    const f = await fixture(t)
    await assert.rejects(f.create({ ...request, ...patch }))
    assert.deepEqual(f.runners, [])
    assert.deepEqual(f.writes, [])
    assert.deepEqual(fs.readdirSync(f.home), [])
  })
}

for (const patch of [{ provider: 'p' }, { model: 'm' }, { reasoning_effort: 'high' }]) {
  test(`configure rejects isolated ${Object.keys(patch)[0]} without a stored route`, async t => {
    const f = await fixture(t)
    await assert.rejects(f.configure(patch))
    assert.deepEqual(f.runners, [])
    assert.deepEqual(f.writes, [])
    assert.deepEqual(fs.readdirSync(f.home), [])
  })
}

test('a missing agent prevents pinning or saving the runner', async t => {
  const f = await fixture(t, { missingAgent: true })
  await assert.rejects(f.configure(settings))
  assert.equal(f.runners.length, 1)
  assert.deepEqual(f.writes, [])
  assert.deepEqual(fs.readdirSync(f.home), [])
})

test('reuse creates one configured runner and persists its schedule target', async t => {
  const f = await fixture(t)
  const result = await f.create(request)
  assert.equal(result.ok, true)
  assert.equal(f.runners.length, 1)
  assert.equal(f.runners[0].agentPreset, 'standard')
  assert.equal(f.runners[0].cwd, f.home)
  assert.deepEqual(f.model.current(), { provider: 'p', model: 'm', reasoningEffort: 'high' })
  assert.equal(f.session.access, 'read-only')
  assert.equal(f.writes.length, 1)
  assert.deepEqual(f.writes[0].target, { kind: 'session', sessionId: 'runner' })
  const saved = JSON.parse(fs.readFileSync(f.store, 'utf8')).tasks.task
  assert.equal(saved.runnerSessionId, 'runner')
  assert.equal(saved.runMode, 'reuse')
  assert.equal(result.run.runnerSessionId, saved.runnerSessionId)
})

test('reapplying identical settings keeps the runner and does not rewrite storage', async t => {
  const f = await fixture(t)
  const initial = await f.create(request)
  fs.utimesSync(f.store, 1000, 1000)
  const before = fs.statSync(f.store).mtimeMs
  const result = await f.configure(settings)
  assert.deepEqual(result.run, initial.run)
  assert.equal(f.runners.length, 1)
  assert.equal(f.writes.length, 1)
  assert.equal(fs.statSync(f.store).mtimeMs, before)
})

test('directory combines model information and async preset roster', async t => {
  const f = await fixture(t)
  const catalog = await f.modes()
  assert.deepEqual(catalog.models, [{ provider: 'p', model: 'm', efforts: ['high'] }])
  assert.deepEqual(catalog.agentPresets, ['standard'])
})

test('failed permission readback and failed flush leave original task intact', async t => {
  const f = await fixture(t)
  f.services.permissionPresets.set = () => {}
  await assert.rejects(f.configure(settings))
  f.services.sessions.flush = async () => false
  f.session.access = 'read-only'
  await assert.rejects(f.configure(settings))
  assert.deepEqual(f.writes, [])
})

test('stale editor cannot replace destination; reset restores native new target', async t => {
  const f = await fixture(t)
  f.task.updatedAt = 'v2'
  await assert.rejects(f.configure({ ...settings, expectedUpdatedAt: 'v1' }), { status: 409 })
  assert.equal(f.runners.length, 0)
  await f.configure(settings)
  await f.restart()
  assert.equal((await f.configure({})).run.reasoningEffort, 'high')
  await f.configure({ reset: true })
  assert.deepEqual(f.task.target, { kind: 'new', create: {} })
})

test('fresh delivery blocks stale reuse, retries after restart and rotates once', async t => {
  const f = await fixture(t)
  f.task.status = 'active'
  await f.create({ ...request, run_mode: 'fresh' })
  f.task.lastDelivery = { targetSessionId: 'runner', messageId: 'message' }
  const agent = { session: f.session, model: f.model, inbox: { nextTurn: [], nextStep: [] } }
  f.services.sessionController.create = async () => { throw Error('offline') }
  await assert.rejects(f.events['schedule/resolve-agent']('runner', async () => agent))
  await new Promise(resolve => setTimeout(resolve, 400))
  assert.match((await f.configure({})).run.problem, /offline/)
  f.services.sessionController.create = async () => ({ sessionId: 'second' })
  f.services.agents.get = id => ({ ...agent, session: { ...f.session, id } })
  await f.restart()
  f.events['schedule/changed']()
  await new Promise(resolve => setTimeout(resolve, 400))
  assert.equal(f.task.target.sessionId, 'second')
  assert.equal(f.writes.length, 2)
  await f.restart()
  await new Promise(resolve => setTimeout(resolve, 400))
  assert.equal(f.writes.length, 2)
})
