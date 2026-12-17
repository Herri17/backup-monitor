import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Themes } from '../server/themes.ts';

const builtin = join(import.meta.dirname, '..', 'web', 'public', 'themes');

function customDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'bm-themes-'));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  return dir;
}

describe('Themes', () => {
  it('lists the built-in themes and uses neutral as fallback default', () => {
    const t = new Themes(builtin, '/does/not/exist', 'unknown');
    const l = t.list();
    expect(l.default).toBe('neutral');
    expect(l.themes.map((x) => x.id)).toEqual(['neutral', 'bogerpass']);
    expect(l.themes.find((x) => x.id === 'bogerpass')?.label).toBe('BogerPass');
  });

  it('serves built-in theme files and nothing outside the whitelist', () => {
    const t = new Themes(builtin, '/does/not/exist', 'bogerpass');
    expect(t.file('bogerpass', 'theme.css')?.body.toString()).toContain('--accent-strong: #a05a6c');
    expect(t.file('bogerpass', 'logo-dark.svg')?.type).toBe('image/svg+xml');
    expect(t.file('bogerpass', 'package.json')).toBeUndefined();
    expect(t.file('bogerpass', '../neutral/theme.css')).toBeUndefined();
    expect(t.file('../etc', 'theme.css')).toBeUndefined();
  });

  it('loads custom themes, extends a built-in one and falls back for logos', () => {
    const dir = customDir({
      'ozean/theme.css': ':root{--accent-strong:#0b6e7a}',
      'ozean/theme.json': JSON.stringify({ label: 'Ozean', extends: 'bogerpass', themeColor: { light: '#fff', dark: 'red' } }),
      'nocss/theme.json': '{}',
      'Bad Name/theme.css': ':root{}',
      'neutral/theme.css': ':root{}',
    });
    const t = new Themes(builtin, dir, 'ozean');
    const l = t.list();
    expect(l.default).toBe('ozean');
    expect(l.themes.map((x) => x.id)).toEqual(['neutral', 'bogerpass', 'ozean']);
    const oz = l.themes.find((x) => x.id === 'ozean')!;
    expect(oz).toMatchObject({ label: 'Ozean', custom: true, themeColor: { light: '#fff' } });
    const css = t.file('ozean', 'theme.css')!.body.toString();
    expect(css.indexOf('#a05a6c')).toBeGreaterThanOrEqual(0); // base first …
    expect(css.indexOf('#0b6e7a')).toBeGreaterThan(css.indexOf('#a05a6c')); // … own rules win
    // logo from the base theme (bogerpass), favicon too
    expect(t.file('ozean', 'logo-light.svg')!.body.toString()).toContain('#A05A6C');
  });

  it('ignores symlinks that leave the themes folder', () => {
    const outside = customDir({ 'evil/theme.css': ':root{}' });
    const dir = customDir({});
    symlinkSync(join(outside, 'evil'), join(dir, 'evil'));
    const t = new Themes(builtin, dir, 'neutral');
    expect(t.list().themes.map((x) => x.id)).not.toContain('evil');
  });

  it('picks up new custom themes after the rescan interval', () => {
    let now = 0;
    const dir = customDir({});
    const t = new Themes(builtin, dir, 'neutral', () => now);
    expect(t.list().themes).toHaveLength(2);
    mkdirSync(join(dir, 'neu'));
    writeFileSync(join(dir, 'neu', 'theme.css'), ':root{}');
    expect(t.list().themes).toHaveLength(2);
    now = 11_000;
    expect(t.list().themes.map((x) => x.id)).toContain('neu');
  });
});
