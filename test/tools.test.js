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
  const writes = []
  const task = { id: 'task', kind: 'rrule', title: request.title, target: { kind: 'new' } }
  const session = { id: 'runner', header: { cwd: home }, access: 'workspace-write' }
  const model = { current: {}, select(value) { this.current = value } }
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
    agentPresets: { async remoteExportList() { return { presets: [{ id: 'standard' }] } } },
    permissionPresets: {
      names: ['read-only', 'workspace-write'],
      resolve(name) { return this.names.includes(name) ? name : undefined },
      current: target => target.access,
      set(target, value) { target.access = value },
    },
    agents: { get: id => !missingAgent && id === session.id ? { session, model } : undefined },
    sessions: { async flush() {} },
    llm: { async resolveCallConfig(config) { return config } },
  }
  apply({
    get: name => services[name], tools: { register: tool => tools.set(tool.name, tool) },
    systemPrompt: { section() {} }, inject() {}, on() {}, effect() {},
  })
  const exec = { agent: { session: { id: 'caller', header: { cwd: home } } } }
  return {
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
  assert.deepEqual(f.model.current, { provider: 'p', model: 'm', reasoningEffort: 'high' })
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
