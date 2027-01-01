import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deleteSession, listSessions, saveSession } from '../src/engine/sessions.ts'

function memoryStorage() {
  const data = new Map()
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  }
}

test('session statistics survive reload, update by id, and delete independently', () => {
  const storage = memoryStorage()
  const first = { id: 'one', date: 1, drillType: 'mixed', made: 2, attempted: 3, dribbles: 10, maxDpm: 120, formScore: 80 }
  const second = { id: 'two', date: 2, drillType: 'dribble', made: 0, attempted: 0, dribbles: 5, maxDpm: 90, formScore: null }
  saveSession(first, storage); saveSession(second, storage)
  saveSession({ ...first, dribbles: 11 }, storage)
  assert.deepEqual(listSessions(storage), [second, { ...first, dribbles: 11 }])
  deleteSession('one', storage)
  assert.deepEqual(listSessions(storage), [second])
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem('formlab-sessions-v1'))[0]).sort(), Object.keys(second).sort())
})

test('invalid saved data and storage failures are reported without overwriting data', () => {
  const storage = memoryStorage()
  storage.setItem('formlab-sessions-v1', '{"broken":true}')
  assert.throws(() => listSessions(storage), /invalid/)
  assert.throws(() => saveSession({ id: 'one', date: 1, drillType: 'shooting', made: 0, attempted: 0, dribbles: 0, maxDpm: 0, formScore: null }, storage), /invalid/)
  assert.equal(storage.getItem('formlab-sessions-v1'), '{"broken":true}')
  assert.throws(() => saveSession({ id: 'one', date: 1, drillType: 'shooting', made: 1, attempted: 0, dribbles: 0, maxDpm: 0, formScore: null }, memoryStorage()), /invalid/)
  assert.throws(() => saveSession({ id: 'one', date: 1, drillType: 'shooting', made: 0, attempted: 0, dribbles: 0, maxDpm: 0, formScore: null }, { getItem: () => null, setItem: () => { throw new Error('quota exceeded') } }), /quota/)
})

test('timed workout statistics persist alongside legacy sessions and reject invalid results', () => {
  const storage = memoryStorage()
  const entry = {
    id: 'timed', date: 3, drillType: 'dribble', made: 0, attempted: 0, dribbles: 10, maxDpm: 120, formScore: null,
    workout: { mode: 'crossover', completed: true, targets: 4, averageReactionMs: 340, combo: 2, crossovers: 3, slideDistance: 0, hipDrop: null, fastestReleaseMs: null },
  }
  saveSession(entry, storage)
  assert.deepEqual(listSessions(storage), [entry])
  assert.throws(() => saveSession({ ...entry, workout: { ...entry.workout, averageReactionMs: -1 } }, storage), /invalid/)
  assert.deepEqual(listSessions(storage), [entry])
})
