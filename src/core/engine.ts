import * as path from 'node:path';
import { buildGraph } from './graph.js';
import { computeHot, scoreFocus } from './hot.js';
import { detectMeta } from './meta.js';
import { scanRepo } from './scanner.js';
import { PROFILES } from './types.js';
import type { EngineResult, GraphResult, HotResult, ProfileName } from './types.js';

export interface RunOptions {
  profile?: ProfileName;
  /** Focus terms: files matching these (and 1-hop neighbors) get ranked. */
  focus?: string[];
  /** Override the profile's hotspot window. */
  hotDays?: number;
  /**
   * Build the JS/TS + Python import graph. Needed for entries, cold-file
   * detection, workspace packages and focus scoring. Default: true.
   */
  needGraph?: boolean;
  /**
   * Run `git log` hotspot analysis. Default: true. Skip on read-only listing
   * calls where commit recency is irrelevant.
   */
  needHot?: boolean;
}

function emptyGraph(): GraphResult {
  return {
    imports: new Map(),
    importedBy: new Map(),
    entries: [],
    reachable: new Set(),
    cold: [],
    edgeCount: 0,
    workspacePackages: [],
  };
}

function emptyHot(hotDays: number): HotResult {
  return {
    commits: new Map(),
    lastTouch: new Map(),
    hot: new Set(),
    hotDays,
    totalCommits: 0,
  };
}

/**
 * Run the full pipeline: scan -> import graph -> git hotspots -> focus ->
 * metadata. The graph builder receives the complete file list so
 * package.json / tsconfig stay visible for entry detection.
 */
export function runEngine(root: string, opts: RunOptions = {}): EngineResult {
  const profileName = opts.profile ?? 'balanced';
  const profile = PROFILES[profileName];
  const absRoot = path.resolve(root);
  const t0 = performance.now();
  const scan = scanRepo(absRoot, profile);
  // focus scoring needs the import graph, so a focus request forces it.
  const needGraph = opts.needGraph !== false || (opts.focus?.length ?? 0) > 0;
  const needHot = opts.needHot !== false;
  const graph = needGraph ? buildGraph(absRoot, scan.files) : emptyGraph();
  const hot = needHot ? computeHot(absRoot, opts.hotDays ?? profile.hotDays) : emptyHot(profile.hotDays);
  const focus =
    opts.focus?.length
      ? scoreFocus(scan.files, graph.imports, graph.importedBy, opts.focus)
      : null;
  const meta = detectMeta(absRoot, scan.files, graph.workspacePackages);
  const rawTokens = scan.files.reduce((sum, f) => sum + f.tokens, 0);
  const stats = {
    rawTokens,
    rawFiles: scan.files.length,
    briefTokens: 0,
    reductionPct: 0,
    entries: graph.entries.length,
    coldFiles: graph.cold.length,
    hotFiles: hot.hot.size,
    edges: graph.edgeCount,
    workspacePackages: graph.workspacePackages.length,
    scanMs: scan.ms,
    totalMs: 0,
  };
  return {
    root: absRoot,
    profile: profileName,
    scan,
    graph,
    hot,
    focus,
    meta,
    stats: {
      ...stats,
      totalMs: Math.round(performance.now() - t0),
    },
  };
}
