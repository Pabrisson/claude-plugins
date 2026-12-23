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
const KEY = 'MAPILLARY_TOKEN', OPTION = 'CLAUDE_PLUGIN_OPTION_MAPILLARY_TOKEN', GOOD = 'MLY|1234567890|abcdefABCDEF0123'
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'osint-hook-'))

// One session start in the plugin data `d`; returns the key as a later Bash command of the session sees it.
function start(d, env = {}) {
  const envFile = path.join(tmp(), 'env')
  fs.writeFileSync(envFile, '')
  const r = spawnSync('sh', ['-c', command], { env: { PATH: process.env.PATH, CLAUDE_PLUGIN_DATA: d, CLAUDE_ENV_FILE: envFile, ...env }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  const own = env[KEY] ? { [KEY]: env[KEY] } : {}
  return spawnSync('sh', ['-c', `. '${envFile}'; printf %s "$${KEY}"`], { env: { PATH: process.env.PATH, ...own }, encoding: 'utf8' }).stdout
}

test('SessionStart keeps the key in the plugin data (owner only) and exports it', { skip }, () => {
  const d = path.join(tmp(), 'the data'), file = path.join(d, 'mapillary-token')
  assert.equal(start(d, { [OPTION]: ` ${GOOD} \n` }), GOOD)
  assert.equal(fs.readFileSync(file, 'utf8'), GOOD)
  assert.equal(fs.statSync(file).mode & 0o077, 0)
  assert.equal(start(path.join(tmp(), 'data')), '')
})

test("a session that gets no key from Claude Code keeps the last known one, behind the user's own variable", { skip }, () => {
  const d = path.join(tmp(), 'data')
  start(d, { [OPTION]: GOOD })
  assert.equal(start(d), GOOD)
  assert.equal(start(d, { [OPTION]: '' }), GOOD)
  assert.equal(start(d, { [KEY]: 'mine' }), 'mine')
  assert.equal(start(d, { [OPTION]: 'new' }), 'new')
  assert.equal(start(d), 'new')
})

test('a malformed key is neither exported nor kept', { skip }, () => {
  for (const bad of ['x;exit 3', '$(id)', "a'b"]) {
    const d = path.join(tmp(), 'data')
    start(d, { [OPTION]: GOOD })
    assert.equal(start(d, { [OPTION]: bad }), '', bad)
    assert.ok(!fs.existsSync(path.join(d, 'mapillary-token')), bad)
  }
})
