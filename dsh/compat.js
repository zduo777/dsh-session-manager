/**
 * Compatibility helpers for the DSH host APIs used by this plugin.
 *
 * DSH 0.2.x exposed workspace paths directly on the registry record and a
 * `sessionProjectionCache.cachedSnapshot(header)` reader. DSH 0.4 moved paths
 * into the workspace environment and replaced that cache reader with
 * `checkpointRowsForHeader(header)`. Keep the old fallbacks so one build can
 * run against both product lines.
 */

const isString = (value) => typeof value === 'string'
const isObject = (value) => value !== null && typeof value === 'object'

/** Projection values as the overview expects them, from either cache API. */
function normalizeProjectionValues(values) {
  if (!isObject(values)) return undefined
  const titleValue = values.title
  const title = isString(titleValue)
    ? titleValue
    : isObject(titleValue) && isString(titleValue.title)
      ? titleValue.title
      : undefined
  const normalized = {
    title,
    sessionStats: isObject(values.sessionStats) ? values.sessionStats : undefined,
    sessionListMetadata: isObject(values.sessionListMetadata) ? values.sessionListMetadata : undefined
  }
  return title !== undefined
    || normalized.sessionStats !== undefined
    || normalized.sessionListMetadata !== undefined
    ? normalized
    : undefined
}

/**
 * Read title / turn statistics / list metadata from the projection cache.
 * @param {object|undefined} cache `ctx.sessionProjectionCache` or a test double.
 * @param {object} header Session header owned by the cache identity.
 * @returns {{title?: string, sessionStats?: object, sessionListMetadata?: object}|undefined}
 */
export function readProjectionSnapshot(cache, header) {
  if (!isObject(cache) || !isObject(header)) return undefined

  if (typeof cache.checkpointRowsForHeader === 'function') {
    try {
      const rows = cache.checkpointRowsForHeader(header)
      if (isObject(rows)) {
        const fromRows = normalizeProjectionValues({
          title: isObject(rows.title) ? rows.title.val : undefined,
          sessionStats: isObject(rows.sessionStats) ? rows.sessionStats.val : undefined,
          sessionListMetadata: isObject(rows.sessionListMetadata) ? rows.sessionListMetadata.val : undefined
        })
        if (fromRows !== undefined) return fromRows
      }
    } catch {
      /* Fall through to the 0.2.x reader and then to "no cache row". */
    }
  }

  if (typeof cache.cachedSnapshot === 'function') {
    try {
      const snapshot = cache.cachedSnapshot(header)
      const fromSnapshot = normalizeProjectionValues(isObject(snapshot?.values) ? snapshot.values : snapshot)
      if (fromSnapshot !== undefined) return fromSnapshot
    } catch {
      /* Treat an unreadable cache row as a cache miss. */
    }
  }

  return undefined
}

/** Whether a projection cache can be read at all on this DSH build. */
export function projectionCacheAvailable(cache) {
  return isObject(cache)
    && (typeof cache.checkpointRowsForHeader === 'function' || typeof cache.cachedSnapshot === 'function')
}

/**
 * Resolve the directory a workspace owns on both registry shapes.
 * DSH 0.2.x: `workspace.path`; DSH 0.4: default environment's main directory.
 * @param {object} registry `ctx.workspaceRegistry`.
 * @param {object} workspace Workspace record/entity.
 * @returns {string} canonical directory, or an empty string when unavailable.
 */
export function readWorkspacePath(registry, workspace) {
  if (isString(workspace?.path) && workspace.path !== '') return workspace.path
  const environmentId = workspace?.defaultEnvironmentId
  if (!isString(environmentId) || environmentId === '') return ''
  try {
    if (typeof registry?.environments?.mainDirectory === 'function') {
      const path = registry.environments.mainDirectory(environmentId)
      if (isString(path) && path !== '') return path
    }
    const environment = registry?.environments?.get?.(environmentId)
    const path = environment?.resources?.[0]?.path
    if (isString(path) && path !== '') return path
  } catch {
    /* Missing or partial environment: the session falls into the orphan group. */
  }
  return ''
}
