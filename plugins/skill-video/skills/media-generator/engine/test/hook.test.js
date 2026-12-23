import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'hooks', 'hooks.json')
const command = JSON.parse(fs.readFileSync(HOOKS, 'utf8')).hooks.SessionStart[0].hooks[0].command
const skip = process.platform === 'win32'
const KEYS = { ELEVENLABS_API_KEY: 'elevenlabs-key', OPENROUTER_API_KEY: 'openrouter-key', OPENROUTER_MANAGEMENT_KEY: 'openrouter-management-key', KIE_API_KEY: 'kie-key' }

// One session start: `options` are what Claude Code hands over, `env` the user's own variables.
// Returns each key as a later Bash command of the session sees it.
function start(data, options = {}, env = {}) {
  const envFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'media-hook-')), 'env')
  fs.writeFileSync(envFile, '')
  const given = Object.fromEntries(Object.entries(options).map(([k, v]) => [`CLAUDE_PLUGIN_OPTION_${k}`, v]))
  const base = { PATH: process.env.PATH, ...env }
  const r = spawnSync('sh', ['-c', command], { env: { ...base, CLAUDE_PLUGIN_DATA: data, CLAUDE_ENV_FILE: envFile, ...given }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  const print = Object.keys(KEYS).map(k => `printf '%s\\n' "$${k}"`).join('; ')
  const out = spawnSync('sh', ['-c', `. '${envFile}'; ${print}`], { env: base, encoding: 'utf8' }).stdout.split('\n')
  return Object.fromEntries(Object.keys(KEYS).map((k, i) => [k, out[i]]))
}
const dataDir = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'media-hook-')), 'the data')
const all = Object.fromEntries(Object.keys(KEYS).map((k, i) => [k, `fake_${i}-key`]))
const none = Object.fromEntries(Object.keys(KEYS).map(k => [k, '']))

test('SessionStart keeps each key in the plugin data (owner only) and exports it', { skip }, () => {
  const d = dataDir()
  assert.deepEqual(start(d, { ...all, KIE_API_KEY: ' fake_3-key \n' }), all)
  for (const [k, f] of Object.entries(KEYS)) {
    assert.equal(fs.readFileSync(path.join(d, f), 'utf8'), all[k])
    assert.equal(fs.statSync(path.join(d, f)).mode & 0o077, 0)
  }
  assert.deepEqual(start(dataDir()), none)
})

test('a session that gets no key from Claude Code keeps the last known ones; a new key replaces its own', { skip }, () => {
  const d = dataDir()
  start(d, all)
  assert.deepEqual(start(d), all)
  assert.deepEqual(start(d, none), all)
  assert.deepEqual(start(d, { KIE_API_KEY: 'new' }), { ...all, KIE_API_KEY: 'new' })
  assert.deepEqual(start(d), { ...all, KIE_API_KEY: 'new' })
})

test("without a key from Claude Code, the user's own variable wins over the last known key", { skip }, () => {
  const d = dataDir()
  start(d, all)
  assert.deepEqual(start(d, {}, { KIE_API_KEY: 'mine' }), { ...all, KIE_API_KEY: 'mine' })
  assert.deepEqual(start(d), all)
})

test('a malformed key is neither exported nor kept', { skip }, () => {
  for (const bad of ['x;exit 3', '$(id)', "a'b"]) {
    const d = dataDir()
    start(d, all)
    assert.deepEqual(start(d, { ...all, KIE_API_KEY: bad }), { ...all, KIE_API_KEY: '' }, bad)
    assert.ok(!fs.existsSync(path.join(d, 'kie-key')), bad)
  }
})
