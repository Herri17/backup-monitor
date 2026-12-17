// Themes: built-in ones ship with the frontend (dist/web/themes/<id>/), custom
// ones are folders in THEMES_DIR (a read-only volume). A theme is a folder with
// theme.css (required) plus optional theme.json, logos and favicons; missing
// optional files fall back to the theme named in "extends", then to neutral.
// See docs/themes.md.

import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import type { ThemeInfo, ThemesResponse } from '../shared/types.ts';
import { log } from './log.ts';

export const BUILTIN_THEMES = ['neutral', 'bogerpass'] as const;
export const FALLBACK_THEME = 'neutral';

/** Files a theme may provide; nothing else is ever served from a theme folder. */
export const THEME_FILES: Record<string, string> = {
  'theme.css': 'text/css; charset=utf-8',
  'theme.json': 'application/json; charset=utf-8',
  'logo-light.svg': 'image/svg+xml',
  'logo-dark.svg': 'image/svg+xml',
  'favicon.svg': 'image/svg+xml',
  'favicon-32.png': 'image/png',
  'favicon.ico': 'image/x-icon',
  'apple-touch-icon.png': 'image/png',
};

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_FILE = 512 * 1024;
const RESCAN_MS = 10_000;

interface ThemeEntry extends ThemeInfo {
  dir: string;
  extends?: string;
}

interface ThemeJson {
  label?: unknown;
  extends?: unknown;
  themeColor?: { light?: unknown; dark?: unknown };
}

const COLOR = /^#[0-9a-fA-F]{3,8}$/;

function readJson(dir: string): ThemeJson {
  try {
    const raw = readFileSync(join(dir, 'theme.json'), 'utf8');
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' ? (v as ThemeJson) : {};
  } catch {
    return {};
  }
}

function isFile(path: string): boolean {
  try {
    const s = statSync(path);
    return s.isFile() && s.size <= MAX_FILE;
  } catch {
    return false;
  }
}

function entry(id: string, dir: string, custom: boolean): ThemeEntry {
  const j = readJson(dir);
  const e: ThemeEntry = { id, dir, custom, label: typeof j.label === 'string' && j.label.trim() ? j.label.trim().slice(0, 40) : id };
  if (typeof j.extends === 'string' && (BUILTIN_THEMES as readonly string[]).includes(j.extends)) e.extends = j.extends;
  const tc: { light?: string; dark?: string } = {};
  if (typeof j.themeColor?.light === 'string' && COLOR.test(j.themeColor.light)) tc.light = j.themeColor.light;
  if (typeof j.themeColor?.dark === 'string' && COLOR.test(j.themeColor.dark)) tc.dark = j.themeColor.dark;
  if (tc.light || tc.dark) e.themeColor = tc;
  return e;
}

export class Themes {
  private custom: ThemeEntry[] = [];
  private scannedAt = 0;
  private readonly builtin: ThemeEntry[];
  private readonly customDir: string;
  private readonly now: () => number;
  readonly defaultId: string;

  constructor(builtinDir: string, customDir: string, defaultId: string, now: () => number = Date.now) {
    this.customDir = customDir;
    this.defaultId = defaultId;
    this.now = now;
    this.builtin = BUILTIN_THEMES.map((id) => entry(id, join(builtinDir, id), false));
    this.rescan();
    if (!this.get(defaultId)) log.warn(`THEME "${defaultId}" nicht gefunden, nutze "${FALLBACK_THEME}"`);
  }

  private rescan(): void {
    this.scannedAt = this.now();
    const found: ThemeEntry[] = [];
    let names: string[] = [];
    try {
      names = readdirSync(this.customDir);
    } catch {
      this.custom = [];
      return; // no custom themes mounted
    }
    let root: string;
    try {
      root = realpathSync(this.customDir);
    } catch {
      this.custom = [];
      return;
    }
    for (const name of names.sort()) {
      if (!ID.test(name)) continue;
      if ((BUILTIN_THEMES as readonly string[]).includes(name)) {
        log.warn(`Eigenes Theme "${name}" ignoriert: Name ist für ein eingebautes Theme reserviert`);
        continue;
      }
      let dir: string;
      try {
        dir = realpathSync(join(this.customDir, name));
      } catch {
        continue;
      }
      if (!dir.startsWith(root + sep) || !statSync(dir).isDirectory()) continue;
      if (!isFile(join(dir, 'theme.css'))) {
        log.warn(`Eigenes Theme "${name}" ignoriert: theme.css fehlt oder ist größer als 512 KB`);
        continue;
      }
      found.push(entry(name, dir, true));
    }
    this.custom = found;
  }

  private all(): ThemeEntry[] {
    if (this.now() - this.scannedAt > RESCAN_MS) this.rescan();
    return [...this.builtin, ...this.custom];
  }

  private get(id: string): ThemeEntry | undefined {
    return this.all().find((t) => t.id === id);
  }

  /** Configured default, or the fallback when it does not exist (anymore). */
  resolvedDefault(): string {
    return this.get(this.defaultId) ? this.defaultId : FALLBACK_THEME;
  }

  list(): ThemesResponse {
    return {
      default: this.resolvedDefault(),
      themes: this.all().map(({ id, label, custom, themeColor }) => ({ id, label, custom, ...(themeColor ? { themeColor } : {}) })),
    };
  }

  /**
   * Contents of a theme file. theme.css of a theme with "extends" is the base
   * theme's CSS followed by its own (so a custom theme only overrides what it
   * changes). Other files fall back to the base theme, then to neutral.
   */
  file(id: string, name: string): { body: Buffer; type: string } | undefined {
    const type = THEME_FILES[name];
    if (!type || !ID.test(id)) return undefined;
    const t = this.get(id);
    if (!t) return undefined;
    const read = (e: ThemeEntry | undefined): Buffer | undefined => {
      if (!e) return undefined;
      const path = join(e.dir, name);
      return isFile(path) ? readFileSync(path) : undefined;
    };
    if (name === 'theme.css') {
      const own = read(t);
      if (!own) return undefined;
      const base = t.extends ? read(this.get(t.extends)) : undefined;
      return { body: base ? Buffer.concat([base, Buffer.from('\n'), own]) : own, type };
    }
    if (name === 'theme.json') {
      const own = read(t);
      return own ? { body: own, type } : undefined;
    }
    const body = read(t) ?? read(t.extends ? this.get(t.extends) : undefined) ?? read(this.get(FALLBACK_THEME));
    return body ? { body, type } : undefined;
  }
}
