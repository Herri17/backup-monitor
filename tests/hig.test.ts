import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Apple Human Interface Guidelines, checked in the source (as in PrintQueue).
// Rendered sizes were checked in the browser at 375 and 1280 px.

const WEB = path.resolve(import.meta.dirname, '../web/src');
const styles = readFileSync(path.join(WEB, 'styles.css'), 'utf8');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.(svelte|css)$/.test(name) ? [full] : [];
  });
}
const sources = files(WEB).map((f) => ({ f: path.relative(WEB, f), s: readFileSync(f, 'utf8') }));

function scale(name: string): number {
  const v = styles.match(new RegExp(`--fs-${name}:\\s*([\\d.]+)rem`))?.[1];
  if (!v) throw new Error(`--fs-${name} missing`);
  return parseFloat(v) * 16;
}

describe('typography', () => {
  it('uses 17 px for body text, fields and buttons', () => {
    expect(scale('body')).toBe(17);
    expect(styles).toMatch(/body \{[^}]*font: var\(--fs-body\)/);
  });

  it('keeps every step at 12 px or more, titles above body', () => {
    for (const s of ['caption', 'footnote', 'sub']) expect(scale(s)).toBeGreaterThanOrEqual(12);
    for (const s of ['title3', 'title2', 'title1']) expect(scale(s)).toBeGreaterThan(17);
  });

  it('sets font sizes only from the scale', () => {
    const offenders = sources.filter(({ s }) => /font-size:(?!\s*(?:var\(--fs-|max\(0\.9em, var\(--fs-|inherit))/.test(s)).map(({ f }) => f);
    expect(offenders).toEqual([]);
  });
});

describe('hit targets', () => {
  it('makes buttons, fields, toggles, checkbox labels and disclosure 44 px', () => {
    expect(styles).toMatch(/--control-h:\s*2\.75rem/);
    for (const sel of ['\\.btn', '\\.toggle', 'select,\\s*textarea', 'summary', "label:has\\(> input\\[type='checkbox'\\]"]) {
      expect(styles, sel).toMatch(new RegExp(`${sel}[^{]*\\{[^}]*min-height: var\\(--control-h\\)`));
    }
  });

  it('uses no fixed control heights below 44 px', () => {
    const offenders = sources.filter(({ s }) => /min-height:\s*(?:[0-3]?\d|4[0-3])px/.test(s)).map(({ f }) => f);
    expect(offenders).toEqual([]);
  });
});

describe('layout', () => {
  it('lets fields fill their box and never overflow it', () => {
    expect(styles).toMatch(/select,\s*textarea \{[^}]*width: 100%;[^}]*min-width: 0;[^}]*max-width: 100%/);
    expect(styles).toMatch(/overflow-wrap: break-word/);
  });

  it('covers the whole screen and keeps content inside the safe area', () => {
    expect(readFileSync(path.join(WEB, '../index.html'), 'utf8')).toContain('viewport-fit=cover');
    for (const side of ['left', 'right']) expect(styles).toContain(`env(safe-area-inset-${side})`);
  });
});

describe('accessibility settings', () => {
  it('honors Reduce Motion and Increase Contrast', () => {
    expect(styles).toMatch(/prefers-reduced-motion: reduce\)[\s\S]*transition-duration/);
    expect(styles).toMatch(/prefers-contrast: more\)[\s\S]*--text-muted: var\(--text\)/);
  });
});

describe('wording', () => {
  it('uses no native confirm/alert (buttons must name the action)', () => {
    const offenders = sources.filter(({ s }) => /\b(window\.)?(confirm|alert)\(/.test(s)).map(({ f }) => f);
    expect(offenders).toEqual([]);
  });

  it('never labels a button with a bare yes or OK and calls cancel "Abbrechen"', () => {
    const labels = sources.flatMap(({ s }) => [...s.matchAll(/<button[^>]*>\s*([^<{]+?)\s*<\/button>/g)].map((m) => m[1]!.trim()));
    expect(labels.filter((l) => /^(ja|nein|ok|okay)$/i.test(l))).toEqual([]);
    expect(labels.filter((l) => /^(abbruch|cancel|zurück)$/i.test(l))).toEqual([]);
  });
});
