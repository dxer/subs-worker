import type { Env, SourceRecord } from "../types";
import { parseContent } from "../parse";
import {
  buildSourceStatements,
  listSourcesFull,
  refreshAffectedComboCounts,
  sameNodeUris,
  saveSource,
  updateSourceError,
  updateSourceMeta,
  writeStatementGroups,
} from "../store";
import { fetchRemoteSubscription, HttpError, MAX_NODES } from "../security";

/** 刷新单个在线订阅源：失败时记录 lastError 并保留旧节点。 */
export async function refreshOneOnlineSource(
  env: Env,
  src: SourceRecord,
  syncCombos = true
): Promise<{ ok: boolean; error?: string; source: SourceRecord }> {
  if (src.type !== "online" || !src.url) {
    return { ok: false, error: "仅在线订阅可刷新", source: src };
  }
  try {
    const { text: content, userinfo } = await fetchRemoteSubscription(src.url);
    const nodes = parseContent(content).nodes.slice(0, MAX_NODES);
    if (nodes.length === 0) {
      const msg = "刷新后未解析到节点，已保留原节点";
      src.lastError = msg;
      src.failCount = (src.failCount ?? 0) + 1;
      await updateSourceError(env, src.id, msg, true);
      return { ok: false, error: msg, source: src };
    }
    const changed = !sameNodeUris(src.nodes, nodes);
    const now = Date.now();
    src.nodes = nodes;
    if (userinfo) src.userinfo = userinfo;
    src.updatedAt = now;
    src.lastFetchedAt = now;
    src.lastError = undefined;
    src.failCount = 0;
    if (changed) {
      await saveSource(env, src);
      if (syncCombos) await refreshAffectedComboCounts(env, src.id);
    } else {
      await updateSourceMeta(env, src);
    }
    return { ok: true, source: src };
  } catch (e) {
    const msg = e instanceof HttpError ? e.message : "刷新失败";
    src.lastError = msg;
    src.failCount = (src.failCount ?? 0) + 1;
    await updateSourceError(env, src.id, msg, true);
    return { ok: false, error: msg, source: src };
  }
}

/**
 * 批量刷新在线订阅：并发拉取，所有写库语句合并成少量 batch 执行，
 * 仅在节点实际变化时刷新组合计数；Cron 可开启 respectAutoRefresh 跳过已关闭自动刷新的源。
 */
export async function refreshAllOnlineSources(
  env: Env,
  userId?: number,
  opts: { respectAutoRefresh?: boolean } = {}
): Promise<{ refreshed: number; failed: number; sources: SourceRecord[] }> {
  const all = await listSourcesFull(env, userId);
  const online = all.filter(
    (s) =>
      s.type === "online" &&
      Boolean(s.url) &&
      (!opts.respectAutoRefresh || s.autoRefresh !== false)
  );
  let refreshed = 0;
  let failed = 0;
  let anyChanged = false;
  const updated: SourceRecord[] = [];
  const groups: D1PreparedStatement[][] = [];
  const batchSize = 5;

  for (let i = 0; i < online.length; i += batchSize) {
    const batch = online.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (src) => {
        try {
          const { text: content, userinfo } = await fetchRemoteSubscription(src.url!);
          const nodes = parseContent(content).nodes.slice(0, MAX_NODES);
          if (nodes.length === 0) {
            const msg = "刷新后未解析到节点，已保留原节点";
            src.lastError = msg;
            src.failCount = (src.failCount ?? 0) + 1;
            return { ok: false, error: msg, source: src, changed: false };
          }
          const changed = !sameNodeUris(src.nodes, nodes);
          const now = Date.now();
          src.nodes = nodes;
          if (userinfo) src.userinfo = userinfo;
          src.updatedAt = now;
          src.lastFetchedAt = now;
          src.lastError = undefined;
          src.failCount = 0;
          return { ok: true, source: src, changed };
        } catch (e) {
          const msg = e instanceof HttpError ? e.message : "刷新失败";
          src.lastError = msg;
          src.failCount = (src.failCount ?? 0) + 1;
          return { ok: false, error: msg, source: src, changed: false };
        }
      })
    );

    for (const res of results) {
      if (res.ok) {
        refreshed++;
        if (res.changed) anyChanged = true;
      } else {
        failed++;
      }
      updated.push(res.source);
      const ownerId = res.source.userId ?? 1;
      if (res.ok) {
        if (res.changed) {
          groups.push(buildSourceStatements(env.SUBS, res.source, ownerId));
        } else {
          groups.push([
            env.SUBS.prepare(
              "UPDATE sources SET last_error = NULL, fail_count = 0, last_fetched_at = ?, userinfo = COALESCE(?, userinfo), updated_at = ? WHERE id = ?"
            ).bind(
              res.source.lastFetchedAt ?? Date.now(),
              res.source.userinfo ?? null,
              res.source.updatedAt ?? Date.now(),
              res.source.id
            ),
          ]);
        }
      } else {
        groups.push([
          env.SUBS.prepare(
            "UPDATE sources SET last_error = ?, fail_count = fail_count + 1 WHERE id = ?"
          ).bind(res.source.lastError ?? null, res.source.id),
        ]);
      }
    }
  }

  if (groups.length > 0) await writeStatementGroups(env, groups, 500);
  if (anyChanged) await refreshAffectedComboCounts(env);
  return { refreshed, failed, sources: updated };
}
