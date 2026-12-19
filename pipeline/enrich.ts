/**
 * Fuller descriptions for teaser listings. fomo publishes only the first ~100 characters of a
 * description, ending in "…". For events in the next two weeks, this opens each teaser's own event
 * page and reads the summary that page publishes about itself (its description tags or schema.org
 * event data). That text is used only when it begins with the same words as the teaser, so it is
 * the same description, just longer. Nothing is written or guessed.
 *
 * Politeness: at most 1 request per second per host (lib/http.ts), a few hosts at a time, a host is
 * dropped after two failures, and the whole step stops after a time budget.
 */
import * as cheerio from 'cheerio';
import { getText } from './lib/http.ts';
import { clean, decodeEntities, truncate } from './lib/text.ts';
import type { RawEvent } from './schema.ts';

export const MAX_DESCRIPTION = 800;
const SKIP_HOSTS = /(^|\.)(instagram\.com|facebook\.com|fb\.me|x\.com|twitter\.com|tiktok\.com|linktr\.ee|bit\.ly|docs\.google\.com|forms\.gle)$/i;
const TEASER_END = /(?:\.\.\.|…)\s*$/;
const TIMES_PREFIX = /^Times: [^.]*\.\s*/;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function isTeaser(description: string | undefined): boolean {
  return !!description && TEASER_END.test(description);
}

/** The page's own summaries, longest first: description meta tags and schema.org descriptions. */
function summaries(html: string): string[] {
  const $ = cheerio.load(html);
  const out: string[] = [];
  for (const sel of ['meta[property="og:description"]', 'meta[name="description"]', 'meta[name="twitter:description"]']) {
    const v = $(sel).attr('content');
    if (v) out.push(v);
  }
  $('script[type="application/ld+json"]').each((_, el) => {
    const walk = (d: unknown): void => {
      if (Array.isArray(d)) { d.forEach(walk); return; }
      if (!d || typeof d !== 'object') return;
      const o = d as Record<string, unknown>;
      if (typeof o.description === 'string') out.push(o.description);
      if (o['@graph']) walk(o['@graph']);
    };
    try { walk(JSON.parse($(el).text())); } catch { /* not JSON */ }
  });
  return out
    .map(t => clean(decodeEntities(cheerio.load(`<div>${t}</div>`).text())))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
}

/**
 * A longer version of `teaser` from the event page's HTML, or null. Accepted only if it contains
 * the teaser's opening words and is meaningfully longer.
 */
export function fullerDescription(teaser: string, html: string): string | null {
  const times = teaser.match(TIMES_PREFIX)?.[0] ?? '';
  const core = teaser.slice(times.length).replace(TEASER_END, '').trim();
  const key = norm(core).split(' ').slice(0, 8).join(' ');
  if (key.length < 20) return null;
  for (const s of summaries(html)) {
    if (s.length < core.length + 20) break; // sorted longest first; nothing longer remains
    if (!norm(s).includes(key)) continue;
    return truncate(times + s, MAX_DESCRIPTION) ?? null;
  }
  return null;
}

export async function enrichTeasers(events: RawEvent[], opts: { from: string; to: string; budgetMs?: number; parallelHosts?: number }): Promise<{ tried: number; improved: number; hosts: number; stoppedEarly: boolean }> {
  const deadline = Date.now() + (opts.budgetMs ?? 10 * 60_000);
  const byUrl = new Map<string, RawEvent[]>();
  for (const e of events) {
    const day = e.start.slice(0, 10);
    if (!isTeaser(e.description) || (!e.ongoing && (day < opts.from || day > opts.to))) continue;
    let host: string;
    try { host = new URL(e.url).hostname; } catch { continue; }
    if (SKIP_HOSTS.test(host)) continue;
    (byUrl.get(e.url) ?? byUrl.set(e.url, []).get(e.url)!).push(e);
  }
  const byHost = new Map<string, string[]>();
  for (const url of byUrl.keys()) {
    const h = new URL(url).hostname;
    (byHost.get(h) ?? byHost.set(h, []).get(h)!).push(url);
  }
  let tried = 0;
  let improved = 0;
  let stoppedEarly = false;
  const queue = [...byHost.values()].sort((a, b) => a.length - b.length); // many small hosts first
  async function worker() {
    for (let urls = queue.shift(); urls; urls = queue.shift()) {
      let failures = 0;
      for (const url of urls) {
        if (Date.now() > deadline) { stoppedEarly = true; return; }
        if (failures >= 2) break;
        tried++;
        try {
          const html = await getText(url, { accept: 'text/html', timeoutMs: 15_000 });
          failures = 0;
          for (const e of byUrl.get(url)!) {
            const longer = fullerDescription(e.description!, html);
            if (longer) { e.description = longer; improved++; }
          }
        } catch {
          failures++;
        }
      }
    }
  }
  await Promise.all(Array.from({ length: opts.parallelHosts ?? 8 }, worker));
  return { tried, improved, hosts: byHost.size, stoppedEarly };
}
