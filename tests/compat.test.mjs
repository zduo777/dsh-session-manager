import assert from 'node:assert/strict'
import test from 'node:test'

import {
  projectionCacheAvailable,
  readProjectionSnapshot,
  readWorkspacePath
} from '../dsh/compat.js'
import { sessionRootCandidates } from '../dsh/trash.js'

const header = { id: 'session-1', cwd: '/work/a', createdAt: 1, isSeeded: false, version: 4 }

test('0.2.x projection cache snapshot still works', () => {
  const snapshot = {
    title: '旧版标题',
    sessionStats: { turns: 2, steps: 3 },
    sessionListMetadata: { blank: false, lastPromptAt: 5 }
  }
  const cache = { cachedSnapshot: (h) => (h === header ? { values: snapshot } : undefined) }
  assert.deepEqual(readProjectionSnapshot(cache, header), snapshot)
  assert.equal(projectionCacheAvailable(cache), true)
})

test('0.4 projection cache checkpoint rows are normalized', () => {
  const cache = {
    checkpointRowsForHeader: (h) => (h === header
      ? {
          title: { ver: 1, seq: 4, val: '官方标题' },
          sessionStats: { ver: 1, seq: 4, val: { turns: 5, steps: 12 } },
          sessionListMetadata: { ver: 1, seq: 4, val: { blank: false, lastPromptAt: 9 } }
        }
      : undefined)
  }
  assert.deepEqual(readProjectionSnapshot(cache, header), {
    title: '官方标题',
    sessionStats: { turns: 5, steps: 12 },
    sessionListMetadata: { blank: false, lastPromptAt: 9 }
  })
  assert.equal(projectionCacheAvailable(cache), true)
})

test('a new reader that misses falls back to the old snapshot reader', () => {
  const cache = {
    checkpointRowsForHeader: () => undefined,
    cachedSnapshot: () => ({ values: { title: '回退标题' } })
  }
  assert.deepEqual(readProjectionSnapshot(cache, header), {
    title: '回退标题',
    sessionStats: undefined,
    sessionListMetadata: undefined
  })
})

test('unreadable or absent cache rows are a miss', () => {
  const throwing = {
    checkpointRowsForHeader() { throw new Error('bad row') },
    cachedSnapshot() { throw new Error('bad row') }
  }
  assert.equal(readProjectionSnapshot(throwing, header), undefined)
  assert.equal(readProjectionSnapshot(undefined, header), undefined)
  assert.equal(projectionCacheAvailable({}), false)
})

test('workspace path comes from the 0.2 path field or the 0.4 environment', () => {
  assert.equal(readWorkspacePath({}, { path: '/work/a' }), '/work/a')
  const registry = {
    environments: {
      mainDirectory: (id) => (id === 'env-1' ? '/work/b' : undefined)
    }
  }
  assert.equal(
    readWorkspacePath(registry, { id: 'w1', defaultEnvironmentId: 'env-1' }),
    '/work/b'
  )
  assert.equal(readWorkspacePath({}, { id: 'w1' }), '')
  assert.equal(
    readWorkspacePath({ environments: { mainDirectory() { throw new Error('missing') } } }, { defaultEnvironmentId: 'env-x' }),
    ''
  )
})

test('0.4 environment resources can be read without mainDirectory', () => {
  const registry = {
    environments: {
      get: (id) => (id === 'env-1' ? { resources: [{ kind: 'dir', path: '/work/c' }] } : undefined)
    }
  }
  assert.equal(
    readWorkspacePath(registry, { id: 'w1', defaultEnvironmentId: 'env-1' }),
    '/work/c'
  )
})

test('an explicit host home pins session roots to the running profile', () => {
  assert.deepEqual(
    sessionRootCandidates({ home: '/Users/someone', harnessHome: '/Users/someone/.dsh' }),
    ['/Users/someone/.dsh/sessions']
  )
  assert.deepEqual(
    sessionRootCandidates({ configured: '/custom/sessions', harnessHome: '/Users/someone/.dsh' }),
    ['/custom/sessions']
  )
  assert.deepEqual(
    sessionRootCandidates({ home: '/Users/someone' }),
    [
      '/Users/someone/Library/Application Support/dsh-desktop/harness/sessions',
      '/Users/someone/.dsh/sessions'
    ]
  )
})
