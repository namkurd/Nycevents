import { describe, expect, it } from 'vitest';
import { fullerDescription, isTeaser } from '../pipeline/enrich.ts';

const teaser = "Help hand out stew, bread, and fresh fruit to people experiencing homelessness. You'll travel in a delivery…";
const full = "Help hand out stew, bread, and fresh fruit to people experiencing homelessness. You'll travel in a delivery van with a team leader, stopping at several sites in Manhattan. Volunteers must be 18 or older.";

describe('fuller descriptions for teasers', () => {
  it('spots teasers', () => {
    expect(isTeaser(teaser)).toBe(true);
    expect(isTeaser('A whole sentence.')).toBe(false);
  });
  it('takes the page summary when it continues the teaser', () => {
    const html = `<html><head><meta name="description" content="Volunteer with us"><meta property="og:description" content="${full.replace(/'/g, '&#39;')}"></head></html>`;
    expect(fullerDescription(teaser, html)).toBe(full);
  });
  it('reads schema.org event data and keeps a showtimes prefix', () => {
    const html = `<script type="application/ld+json">${JSON.stringify({ '@graph': [{ '@type': 'Event', description: `<p>${full}</p>` }] })}</script>`;
    expect(fullerDescription(`Times: 6pm, 8pm. ${teaser}`, html)).toBe(`Times: 6pm, 8pm. ${full}`);
  });
  it('ignores text that is not the same description, or not longer', () => {
    expect(fullerDescription(teaser, '<meta name="description" content="New York Cares is the largest volunteer organization in the city, connecting tens of thousands of people every year.">')).toBeNull();
    expect(fullerDescription(teaser, `<meta name="description" content="${teaser}">`)).toBeNull();
  });
});
