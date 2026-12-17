// Settings page for notifications (admins):
//   GET  /api/notifications        channels (no secret values), rules, templates
//   PUT  /api/notifications        save; secrets: missing = keep, '' = remove
//   POST /api/notifications/test   test message: { id } of a saved channel or { channel } as entered

import type { Context, Hono } from 'hono';
import { TEMPLATE_KEYS, type NotifyChannelInput, type NotifySettingsUpdate, type NotifySettingsView, type NotifyTestResult } from '../../shared/notify.ts';
import { v } from '../api.ts';
import { log } from '../log.ts';
import type { Runtime } from '../runtime.ts';
import { applyUpdate, channelView, checkChannel, decryptChannel, loadNotify, NotifyConfigError, template } from './config.ts';

export function notifyView(rt: Runtime): NotifySettingsView {
  const n = loadNotify(rt.store);
  return {
    writable: rt.store.writable(),
    summaryTime: n.summaryTime,
    warnings: n.warnings,
    kinds: n.kinds,
    resolved: n.resolved,
    channels: n.channels.map((c) => {
      const status = rt.notifier.status.get(c.id);
      return { ...channelView(c), ...(status ? { status } : {}) };
    }),
    templates: Object.fromEntries(TEMPLATE_KEYS.map((t) => [t.id, template(n, t.id)])) as NotifySettingsView['templates'],
    customTemplates: TEMPLATE_KEYS.map((t) => t.id).filter((k) => n.templates[k] !== undefined),
  };
}

export function registerNotify(app: Hono, rt: Runtime): void {
  const guard = (c: Context) => (rt.built.auth.isAdmin(c) ? undefined : c.json({ error: 'Nur für Admins' }, 403));
  const body = async (c: Context): Promise<Record<string, unknown>> => {
    try {
      const b = (await c.req.json()) as unknown;
      return b && typeof b === 'object' ? (b as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };

  app.on('GET', v('/api/notifications'), (c) => guard(c) ?? c.json(notifyView(rt)));

  app.on('PUT', v('/api/notifications'), async (c) => {
    const denied = guard(c);
    if (denied) return denied;
    if (!rt.store.writable()) return c.json({ error: `${rt.store.dir} ist nicht beschreibbar. Volume für DATA_DIR einhängen.` }, 500);
    try {
      const u = (await body(c)) as NotifySettingsUpdate;
      const next = applyUpdate(rt.store, loadNotify(rt.store), u);
      rt.store.set({ notifications: next });
      const p = rt.built.auth.principal(c);
      log.info('Benachrichtigungen gespeichert', { by: p?.user ?? p?.method, channels: next.channels.length });
      return c.json(notifyView(rt));
    } catch (e) {
      if (e instanceof NotifyConfigError) return c.json({ error: e.message }, 400);
      log.error('Benachrichtigungen: Speichern fehlgeschlagen', { error: String(e) });
      return c.json({ error: 'Interner Fehler' }, 500);
    }
  });

  app.on('POST', v('/api/notifications/test'), async (c) => {
    const denied = guard(c);
    if (denied) return denied;
    const b = await body(c);
    const n = loadNotify(rt.store);
    let channel;
    try {
      if (typeof b.id === 'string' && !b.channel) {
        const stored = n.channels.find((x) => x.id === b.id);
        if (!stored) return c.json({ error: 'Unbekannter Kanal' }, 404);
        channel = decryptChannel(rt.store, stored);
      } else {
        const input = b.channel as NotifyChannelInput;
        const old = input?.id ? n.channels.find((x) => x.id === input.id) : undefined;
        channel = checkChannel(rt.store, input, old);
      }
    } catch (e) {
      if (e instanceof NotifyConfigError) return c.json({ ok: false, error: e.message } satisfies NotifyTestResult);
      throw e;
    }
    const sample = rt.notifier.summaryMessage(rt.built.service);
    const msg = { event: 'test' as const, severity: 'info' as const, vars: sample.vars };
    const rendered = {
      title: `Test vom PBS Monitor: Kanal „${channel.name}“`,
      body: `Wenn du das liest, ist der Kanal richtig eingerichtet.\n\nAktueller Stand: ${sample.vars.status}, ${sample.vars.guests_ok} Gäste aktuell, ${sample.vars.guests_stale} veraltet.`,
      ...(channel.includeLog ? { log: 'INFO: Beispiel für den Log-Auszug\nINFO: so erscheinen die letzten Zeilen eines fehlgeschlagenen Tasks' } : {}),
    };
    try {
      await rt.notifier.send(channel, rendered, msg, []);
      return c.json({ ok: true } satisfies NotifyTestResult);
    } catch (e) {
      return c.json({ ok: false, error: e instanceof Error ? e.message : String(e) } satisfies NotifyTestResult);
    }
  });
}
