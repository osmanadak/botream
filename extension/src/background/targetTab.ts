/** What the choice needs from a chrome.tabs.Tab. */
export interface TabInfo {
  id?: number;
  url?: string;
  lastAccessed?: number;
}

function parse(value: string | undefined): URL | null {
  try {
    return value ? new URL(value) : null;
  } catch {
    return null;
  }
}

/** Pages that can show the picker (not chrome://, the Web Store…). */
export const isPickable = (tab: TabInfo): boolean => /^(https?|file):/i.test(tab.url ?? '');

/**
 * The tab the Extract data preview reads: the one showing `url` (where the items were clicked),
 * else one on the same site; most recently used first. Undefined when neither is open.
 */
export function previewTab<T extends TabInfo>(tabs: readonly T[], url: string): { tab: T; match: 'exact' | 'site' } | undefined {
  const recent = tabs.filter((tab) => tab.id !== undefined && isPickable(tab)).sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  const exact = recent.find((tab) => tab.url === url);
  if (exact) return { tab: exact, match: 'exact' };
  const origin = parse(url)?.origin;
  const sameSite = origin ? recent.find((tab) => parse(tab.url)?.origin === origin) : undefined;
  return sameSite ? { tab: sameSite, match: 'site' } : undefined;
}

/**
 * The tab to show for a capture: the one at `url` (the command's --browser page; same address,
 * else the same site, most recently used first), else the most recently used tab that is not
 * the editor (nor another Botream page: the editor's site refuses the picker). Undefined when no
 * tab can show the picker.
 */
export function chooseTargetTab<T extends TabInfo>(tabs: readonly T[], editorTabId: number | undefined, url: string | null): T | undefined {
  const editorOrigin = parse(tabs.find((tab) => tab.id === editorTabId)?.url)?.origin;
  const candidates = tabs.filter(
    (tab) => tab.id !== undefined && tab.id !== editorTabId && isPickable(tab) && (!editorOrigin || parse(tab.url)?.origin !== editorOrigin),
  );
  const recent = [...candidates].sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  if (url) {
    const exact = recent.find((tab) => tab.url === url);
    if (exact) return exact;
    const wanted = parse(url);
    const sameSite = wanted ? recent.find((tab) => parse(tab.url)?.origin === wanted.origin) : undefined;
    if (sameSite) return sameSite;
  }
  return recent[0];
}
