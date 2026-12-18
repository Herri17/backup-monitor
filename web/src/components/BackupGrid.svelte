<script lang="ts">
  // The one rich element of the overview: per guest in a backup job, which of
  // the last 14 days hold a snapshot, and how old the newest one is against the
  // guest's threshold ("age line"). Only data the monitor already has.
  import type { Guest } from '../../../shared/types.ts';
  import { dateTime, dayKey, dayLabel, relative } from '../lib/format.ts';

  const DAYS = 14;
  let { guests, now }: { guests: Guest[]; now: number } = $props();

  const days = $derived.by(() => {
    const out: { key: string; t: number; weekday: string; day: string }[] = [];
    const seen = new Set<string>();
    for (let i = DAYS - 1; i >= 0; i--) {
      const t = now - i * 86400;
      const key = dayKey(t);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key, t, ...dayLabel(t) });
    }
    return out;
  });
  const today = $derived(dayKey(now));

  const RANK: Record<Guest['health'], number> = { none: 0, stale: 1, unknown: 2, ok: 3, unscheduled: 4 };
  const rows = $derived(
    guests
      .filter((g) => g.health !== 'unscheduled' && !g.template)
      .toSorted((a, b) => RANK[a.health] - RANK[b.health] || a.vmid - b.vmid)
      .map((g) => {
        const perDay = new Map<string, number>();
        for (const t of g.recent ?? []) perDay.set(dayKey(t), (perDay.get(dayKey(t)) ?? 0) + 1);
        const age = g.latest !== undefined ? now - g.latest : undefined;
        // The line spans 1.5 × the threshold, so the threshold mark sits at two thirds.
        const span = g.staleHours > 0 ? g.staleHours * 1.5 * 3600 : undefined;
        return { g, perDay, age, fill: age !== undefined && span ? Math.min(1, age / span) : 1, late: g.health === 'stale' || g.health === 'none' };
      }),
  );
  const missing = $derived(rows.filter((r) => r.late).length);

  function cellTitle(g: Guest, d: { key: string; t: number }, n: number): string {
    const date = dateTime(d.t).slice(0, 10);
    if (n) return `${g.name}, ${date}: ${n === 1 ? '1 Snapshot' : `${n} Snapshots`}`;
    return `${g.name}, ${date}: ${d.key === today ? 'noch kein Snapshot' : 'kein Snapshot'}`;
  }
</script>

<div class="grid-wrap card">
  <div class="head-row" aria-hidden="true">
    <span class="col-name small muted">{rows.length} Gäste in Backup-Jobs</span>
    {#each days as d (d.key)}
      <span class="col-day" class:today={d.key === today}>
        <span class="wd">{d.weekday.slice(0, 2)}</span>
        <span class="dn">{d.day}</span>
      </span>
    {/each}
    <span class="col-age small muted">Letztes Backup</span>
  </div>
  <div class="axis small muted" aria-hidden="true"><span>vor {DAYS - 1} Tagen</span><span>heute</span></div>

  <ol class="grid-rows" aria-label="Snapshots je Gast in den letzten {DAYS} Tagen">
    {#each rows as r (r.g.instance + r.g.vmid)}
      <li>
        <div class="row" class:late={r.late}>
          <span class="col-name">
            <span class="vmid mono">{r.g.vmid}</span>
            <span class="gname">{r.g.name}</span>
          </span>
          {#each days as d (d.key)}
            {@const n = r.perDay.get(d.key) ?? 0}
            <span class="col-day cell" class:has={n > 0} class:pending={!n && d.key === today} title={cellTitle(r.g, d, n)}></span>
          {/each}
          <span class="col-age">
            <span class="age-text">{r.age !== undefined ? relative(r.g.latest, now) : 'kein Backup'}</span>
            <span class="age-line" aria-hidden="true"><span class="age-fill" style:transform="scaleX({r.fill})"></span></span>
          </span>
          <span class="sr-only">
            {r.perDay.size} von {DAYS} Tagen mit Snapshot{r.late ? ', Backup veraltet' : ''}
          </span>
        </div>
      </li>
    {/each}
  </ol>

  <div class="legend small muted">
    <span><span class="cell has" aria-hidden="true"></span> Snapshot vorhanden</span>
    <span><span class="cell" aria-hidden="true"></span> keiner</span>
    <span class="age-legend"><span class="age-line demo" aria-hidden="true"><span class="age-fill" style:transform="scaleX(0.4)"></span></span> Alter, Strich = Schwellwert</span>
    {#if missing}<span class="late-note">{missing} {missing === 1 ? 'Gast' : 'Gäste'} über dem Schwellwert</span>{/if}
  </div>
</div>

<style>
  .grid-wrap {
    --cell: minmax(0, 1fr);
    --name-w: minmax(9rem, 14rem);
    --age-w: 9rem;
    padding: 12px 16px 16px;
  }
  .head-row,
  .row {
    display: grid;
    grid-template-columns: var(--name-w) repeat(14, var(--cell)) var(--age-w);
    column-gap: 4px;
    align-items: center;
  }
  .head-row {
    padding-bottom: 8px;
    border-bottom: 1px solid var(--border);
  }
  .grid-rows {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  /* display only, not a control: dense rows like an instrument panel */
  .row {
    padding: 6px 0;
  }
  .grid-rows {
    padding-top: 4px;
  }
  .col-name {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
    padding-right: 8px;
  }
  .vmid {
    flex: none;
    width: 2.5rem;
    color: var(--text-muted);
    font-size: var(--fs-footnote);
    text-align: right;
  }
  .gname {
    font-size: var(--fs-sub);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .col-day {
    display: grid;
    justify-items: center;
    font-size: var(--fs-caption);
    line-height: 1.3;
    color: var(--text-muted);
  }
  .col-day.today .dn {
    color: var(--text);
  }

  /* the moment: one colour, it means "a snapshot exists" */
  .cell {
    display: block;
    height: 20px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: transparent;
  }
  .cell.has {
    border-color: transparent;
    background: color-mix(in srgb, var(--ok) 80%, var(--surface));
  }
  .cell.pending {
    border-style: dashed;
  }
  .legend .cell {
    display: inline-block;
    width: 14px;
    height: 14px;
    vertical-align: -2px;
  }

  /* signature: age of the newest snapshot against the threshold */
  .col-age {
    display: grid;
    gap: 4px;
    padding-left: 12px;
    font-size: var(--fs-footnote);
    color: var(--text-muted);
  }
  .age-line {
    position: relative;
    display: block;
    height: 2px;
    background: var(--border);
  }
  .age-line::after {
    /* threshold mark at two thirds */
    content: '';
    position: absolute;
    left: 66.6%;
    top: -3px;
    width: 1px;
    height: 8px;
    background: var(--text-muted);
  }
  .age-fill {
    position: absolute;
    inset: 0;
    background: var(--text-muted);
    transform-origin: left;
  }
  .late .age-fill {
    background: var(--warn);
  }
  .late .age-text {
    color: var(--warn);
  }
  .axis {
    display: none;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 20px;
    align-items: center;
    padding-top: 12px;
  }
  .legend > span {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .age-line.demo {
    width: 32px;
  }
  .late-note {
    color: var(--warn);
    margin-left: auto;
  }

  @media (max-width: 640px) {
    .grid-wrap {
      --name-w: 5.5rem;
      --age-w: 0;
      padding: 8px 12px 12px;
    }
    .head-row {
      display: none;
    }
    .axis {
      display: flex;
      justify-content: space-between;
      margin-left: calc(5.5rem + 4px);
      padding-bottom: 4px;
      border-bottom: 1px solid var(--border);
    }
    .head-row,
    .row {
      column-gap: 2px;
    }
    .col-age,
    .vmid {
      display: none;
    }
    .gname {
      font-size: var(--fs-footnote);
    }
    .cell {
      height: 16px;
    }
    .late .gname {
      color: var(--warn);
    }
    .late-note {
      margin-left: 0;
    }
    .age-legend {
      display: none !important;
    }
  }
</style>
