// Tool search: the entries the search shows and the rule that filters them. Entries are read from the lists the toolbars
// already use (the part tool list and the sketch tool catalogue), so a tool appears in the search exactly where it appears
// on the toolbar, with the same name, shortcut, icon and reason. Nothing here is a second list of tools.
import type { IconName } from '../../ui/Icon';
import { TOOL_CATALOG, TOOL_GROUPS } from '../../sketch/tools/catalog';
import type { ToolKind } from '../../sketch/tools/types';
import { partGroupName, type PartTool, type PartToolState } from '../part-tools';

export type SearchIcon = { readonly kind: 'part'; readonly name: IconName } | { readonly kind: 'sketch'; readonly tool: ToolKind };

export interface SearchEntry {
  readonly id: string;
  /** The tool's name, as on the toolbar: "Extrude", "Subtract", "Corner rectangle". */
  readonly label: string;
  /** Where the tool sits: its toolbar group, or for a method, the tool it belongs to ("Combine" for Subtract). */
  readonly context: string;
  readonly shortcut?: string;
  readonly icon: SearchIcon;
  /** Everyday words that also find the tool. */
  readonly keywords: readonly string[];
  /** Why the tool cannot be used now, or null when it can. A tool with a reason is listed, and does not start. */
  readonly reason: string | null;
  readonly run: () => void;
}

/** What the sketch side reads: whether the sketch is being finished (its toolbar is then off). */
export interface SketchSearchState {
  readonly finishing: boolean;
}

/** The part tool's reason, from the same state the toolbar reads. Null when it can be used. */
export function partReason(tool: PartTool, s: PartToolState): string | null {
  if (!tool.disabled(s)) return null;
  if (tool.disabledWhy) return tool.disabledWhy(s);
  if (s.locked) return 'A feature dialog or a preview is open. Finish or cancel it first.';
  if (s.busy) return 'The model is building. Wait for it to finish.';
  return 'Not available now.';
}

/** The entries of part mode: every tool of the part toolbar, a split tool as one entry per method. */
export function partEntries(tools: readonly PartTool[], state: PartToolState): SearchEntry[] {
  const out: SearchEntry[] = [];
  for (const tool of tools) {
    const reason = partReason(tool, state);
    if (tool.methods) {
      for (const m of tool.methods) {
        out.push({
          id: `part:${tool.id}:${m.id}`,
          label: m.label,
          context: tool.text,
          icon: { kind: 'part', name: tool.icon },
          // A method finds itself by its own words; the tool's words belong to the tool, so "cut" finds Subtract, not Join.
          keywords: m.keywords ?? [],
          reason,
          run: m.run,
        });
      }
      continue;
    }
    out.push({
      id: `part:${tool.id}`,
      label: tool.text,
      context: partGroupName(tool.group),
      ...(tool.shortcut ? { shortcut: tool.shortcut } : {}),
      icon: { kind: 'part', name: tool.icon },
      keywords: tool.keywords ?? [],
      reason,
      run: tool.run,
    });
  }
  return out;
}

/** The entries of sketch mode: every method of the sketch toolbar's catalogue, in its order. */
export function sketchEntries(state: SketchSearchState, start: (kind: ToolKind) => void): SearchEntry[] {
  const reason = state.finishing ? 'The sketch is being finished. Wait for it to finish.' : null;
  return TOOL_CATALOG.map((info) => ({
    id: `sketch:${info.kind}`,
    label: info.label,
    context: TOOL_GROUPS.find((g) => g.id === info.group)?.label ?? '',
    ...(info.shortcut ? { shortcut: info.shortcut } : {}),
    icon: { kind: 'sketch' as const, tool: info.kind },
    keywords: info.keywords ?? [],
    reason,
    run: () => start(info.kind),
  }));
}

/** The words of a text, lower case: "Circle, centre point" gives circle, centre, point. */
export function wordsOf(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 0);
}

/**
 * The entries that match a query, best first. Every word typed must start a word of the name (rank 0), of the place the tool
 * sits (rank 1), or of its everyday words (rank 2). An entry whose worst word is weakest comes last. An empty query keeps every
 * entry in toolbar order.
 */
export function searchTools(entries: readonly SearchEntry[], query: string): SearchEntry[] {
  const tokens = wordsOf(query);
  if (tokens.length === 0) return [...entries];
  const ranked: { entry: SearchEntry; rank: number; index: number }[] = [];
  entries.forEach((entry, index) => {
    const label = wordsOf(entry.label);
    const context = wordsOf(entry.context);
    const keywords = entry.keywords.flatMap(wordsOf);
    let rank = 0;
    for (const t of tokens) {
      if (label.some((w) => w.startsWith(t))) continue;
      if (context.some((w) => w.startsWith(t))) {
        rank = Math.max(rank, 1);
        continue;
      }
      if (keywords.some((w) => w.startsWith(t))) {
        rank = Math.max(rank, 2);
        continue;
      }
      return;
    }
    ranked.push({ entry, rank, index });
  });
  ranked.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return ranked.map((r) => r.entry);
}
