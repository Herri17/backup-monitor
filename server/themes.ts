// Themes: built-in ones ship with the frontend (dist/web/themes/<id>/), custom
// ones are folders in THEMES_DIR (a read-only volume) or uploaded in the UI
// (DATA_DIR/themes, removable there). A theme is a folder with
// theme.css (required) plus optional theme.json, logos and favicons; missing
// optional files fall back to the theme named in "extends", then to neutral.
// See docs/themes.md.

import { mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import type { ThemeAdminInfo, ThemeInfo, ThemesResponse } from '../shared/types.ts';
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

export const THEME_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const ID = THEME_ID;
export const MAX_THEME_FILE = 512 * 1024;
const MAX_FILE = MAX_THEME_FILE;
const RESCAN_MS = 10_000;

interface ThemeEntry extends ThemeInfo {
  dir: string;
  extends?: string;
  removable: boolean;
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

function entry(id: string, dir: string, custom: boolean, removable = false): ThemeEntry {
  const j = readJson(dir);
  const e: ThemeEntry = { id, dir, custom, removable, label: typeof j.label === 'string' && j.label.trim() ? j.label.trim().slice(0, 40) : id };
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
  private readonly uploadDir: string | undefined;
  private readonly now: () => number;
  readonly defaultId: string;

  constructor(builtinDir: string, customDir: string, defaultId: string, now: () => number = Date.now, uploadDir?: string) {
    this.customDir = customDir;
    this.uploadDir = uploadDir;
    this.defaultId = defaultId;
    this.now = now;
    this.builtin = BUILTIN_THEMES.map((id) => entry(id, join(builtinDir, id), false));
    this.rescan();
    if (!this.get(defaultId)) log.warn(`THEME "${defaultId}" nicht gefunden, nutze "${FALLBACK_THEME}"`);
  }

  private scanDir(base: string, removable: boolean, taken: Set<string>): ThemeEntry[] {
    const found: ThemeEntry[] = [];
    let names: string[] = [];
    let root: string;
    try {
      names = readdirSync(base);
      root = realpathSync(base);
    } catch {
      return found; // folder missing: no themes there
    }
    for (const name of names.sort()) {
      if (!ID.test(name)) continue;
      if ((BUILTIN_THEMES as readonly string[]).includes(name)) {
        log.warn(`Eigenes Theme "${name}" ignoriert: Name ist für ein eingebautes Theme reserviert`);
        continue;
      }
      if (taken.has(name)) {
        log.warn(`Hochgeladenes Theme "${name}" ignoriert: gleichnamiges Theme in THEMES_DIR`);
        continue;
      }
      let dir: string;
      try {
        dir = realpathSync(join(base, name));
      } catch {
        continue;
      }
      if (!dir.startsWith(root + sep) || !statSync(dir).isDirectory()) continue;
      if (!isFile(join(dir, 'theme.css'))) {
        log.warn(`Eigenes Theme "${name}" ignoriert: theme.css fehlt oder ist größer als 512 KB`);
        continue;
      }
      found.push(entry(name, dir, true, removable));
    }
    return found;
  }

  private rescan(): void {
    this.scannedAt = this.now();
    const mounted = this.scanDir(this.customDir, false, new Set());
    const uploaded = this.uploadDir ? this.scanDir(this.uploadDir, true, new Set(mounted.map((t) => t.id))) : [];
    this.custom = [...mounted, ...uploaded];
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

  /** For the settings page: which themes can be deleted there. */
  adminList(): ThemeAdminInfo[] {
    return this.all().map(({ id, label, custom, themeColor, removable }) => ({ id, label, custom, removable, ...(themeColor ? { themeColor } : {}) }));
  }

  exists(id: string): boolean {
    return Boolean(this.get(id));
  }

  /** Writes an uploaded theme to DATA_DIR/themes/<id> (replacing an older upload). */
  install(id: string, files: Map<string, Buffer>): void {
    if (!this.uploadDir) throw new Error('Kein Ordner für hochgeladene Designs');
    if (!ID.test(id) || (BUILTIN_THEMES as readonly string[]).includes(id)) throw new Error(`Ungültiger Name "${id}"`);
    if (this.all().some((t) => t.id === id && !t.removable)) throw new Error(`"${id}" ist bereits als festes Design vorhanden`);
    mkdirSync(this.uploadDir, { recursive: true });
    const tmp = join(this.uploadDir, `.${id}.${process.pid}.tmp`);
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp);
    for (const [name, body] of files) {
      if (!THEME_FILES[name]) continue;
      writeFileSync(join(tmp, name), body, { mode: 0o644 });
    }
    const target = join(this.uploadDir, id);
    rmSync(target, { recursive: true, force: true });
    renameSync(tmp, target);
    this.rescan();
  }

  remove(id: string): void {
    const t = this.get(id);
    if (!t?.removable || !this.uploadDir) throw new Error('Nur hochgeladene Designs lassen sich löschen');
    rmSync(join(this.uploadDir, id), { recursive: true, force: true });
    this.rescan();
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
