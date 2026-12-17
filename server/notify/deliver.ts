// Turns a message into the format of a channel and sends it.

import nodemailer from 'nodemailer';
import { DEFAULT_WEBHOOK_BODY, type NotifyTemplate, type TemplateKey, type WebhookPreset } from '../../shared/notify.ts';
import type { Channel } from './config.ts';

export type Severity = 'error' | 'warning' | 'ok' | 'info';

export interface Message {
  event: TemplateKey | 'test';
  severity: Severity;
  vars: Record<string, string>;
}

export interface Rendered {
  title: string;
  body: string;
  /** End of the task log, if the channel wants it. */
  log?: string;
}

const PLACEHOLDER = /\{\{\s*([a-z_]+)\s*\}\}/g;

/**
 * Fills {{name}} placeholders. A line whose placeholders are all empty is
 * dropped, so optional values (guests, link …) leave no half sentences.
 */
export function fill(text: string, vars: Record<string, string>): string {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    let used = 0;
    let filled = 0;
    const r = line.replace(PLACEHOLDER, (_, name: string) => {
      used++;
      const v = vars[name] ?? '';
      if (v) filled++;
      return v;
    });
    if (used > 0 && filled === 0) continue;
    out.push(r);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function render(t: NotifyTemplate, m: Message): Rendered {
  return { title: fill(t.title, m.vars).replace(/\s*\n\s*/g, ' '), body: fill(t.body, m.vars) };
}

const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);
/** Keeps the end of a log (the error is usually there). */
const tail = (s: string, max: number) => (s.length <= max ? s : `…${s.slice(s.length - max + 1)}`);
const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const jsonInner = (s: string) => JSON.stringify(s).slice(1, -1);

const EMOJI: Record<Severity, string> = { error: '🔴', warning: '🟠', ok: '🟢', info: 'ℹ️' };
const COLOR: Record<Severity, number> = { error: 0xd93025, warning: 0xf29900, ok: 0x188038, info: 0x1a73e8 };

export class DeliveryError extends Error {}

async function post(url: string, body: unknown, opts: { method?: string; headers?: Record<string, string>; timeoutMs: number }): Promise<void> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'pbs-monitor', ...opts.headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs),
      redirect: 'error',
    });
  } catch (e) {
    const cause = e instanceof Error && 'cause' in e && e.cause instanceof Error ? `: ${e.cause.message}` : '';
    throw new DeliveryError(`Verbindung fehlgeschlagen${cause || (e instanceof Error ? `: ${e.message}` : '')}`);
  }
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 300).replace(/\s+/g, ' ').trim();
    } catch {
      /* no body */
    }
    throw new DeliveryError(`HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
  }
}

async function telegram(ch: Channel, r: Rendered, m: Message, timeoutMs: number): Promise<void> {
  const head = `${EMOJI[m.severity]} <b>${html(r.title)}</b>\n${html(r.body)}`;
  let text = cut(head, 3900);
  if (r.log) text += `\n<pre>${html(tail(r.log, 4000 - text.length - 20))}</pre>`;
  const token = ch.secrets.botToken ?? '';
  if (!/^\d+:[\w-]+$/.test(token)) throw new DeliveryError('Bot-Token ungültig');
  const body: Record<string, unknown> = { chat_id: ch.config.chatId, text, parse_mode: 'HTML', disable_web_page_preview: true };
  if (ch.config.threadId) body.message_thread_id = Number(ch.config.threadId);
  try {
    await post(`https://api.telegram.org/bot${token}/sendMessage`, body, { timeoutMs });
  } catch (e) {
    // never leak the bot token into logs or the UI
    throw new DeliveryError((e instanceof Error ? e.message : String(e)).replaceAll(token, '<token>'));
  }
}

async function email(ch: Channel, r: Rendered, timeoutMs: number): Promise<void> {
  const security = ch.config.security ?? 'starttls';
  const transport = nodemailer.createTransport({
    host: ch.config.host,
    port: Number(ch.config.port || (security === 'tls' ? 465 : 587)),
    secure: security === 'tls',
    requireTLS: security === 'starttls',
    ignoreTLS: security === 'none',
    ...(ch.config.user ? { auth: { user: ch.config.user, pass: ch.secrets.password ?? '' } } : {}),
    connectionTimeout: timeoutMs,
    greetingTimeout: timeoutMs,
    socketTimeout: timeoutMs,
  });
  try {
    await transport.sendMail({
      from: ch.config.from,
      to: (ch.config.to ?? '').split(',').map((s) => s.trim()).filter(Boolean),
      subject: r.title,
      text: r.log ? `${r.body}\n\n--- Log (Ende) ---\n${r.log}\n` : `${r.body}\n`,
    });
  } catch (e) {
    throw new DeliveryError(`SMTP: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    transport.close();
  }
}

function headers(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of (raw ?? '').split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

/** Body of a webhook for its format. */
export function webhookBody(preset: WebhookPreset, template: string | undefined, r: Rendered, m: Message): unknown {
  const all = { ...m.vars, title: r.title, body: r.body, log: r.log ?? '', event: m.event, severity: m.severity };
  switch (preset) {
    case 'discord':
      return {
        username: 'PBS Monitor',
        embeds: [
          {
            title: cut(r.title, 256),
            description: cut(r.body + (r.log ? `\n\`\`\`\n${tail(r.log, 3000)}\n\`\`\`` : ''), 4096),
            color: COLOR[m.severity],
          },
        ],
      };
    case 'slack':
      return { text: `${EMOJI[m.severity]} *${r.title}*\n${r.body}${r.log ? `\n\`\`\`${tail(r.log, 3000)}\`\`\`` : ''}` };
    case 'teams':
      return {
        type: 'message',
        attachments: [
          {
            contentType: 'application/vnd.microsoft.card.adaptive',
            content: {
              $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
              type: 'AdaptiveCard',
              version: '1.4',
              body: [
                { type: 'TextBlock', text: `${EMOJI[m.severity]} ${r.title}`, weight: 'Bolder', size: 'Medium', wrap: true },
                { type: 'TextBlock', text: r.body.replace(/\n/g, '\n\n'), wrap: true },
                ...(r.log ? [{ type: 'TextBlock', text: tail(r.log, 3000), fontType: 'Monospace', wrap: true, size: 'Small' }] : []),
              ],
            },
          },
        ],
      };
    case 'homeassistant':
      // Trigger "Webhook" in an automation: the values are in trigger.json
      return { ...all, message: r.body };
    default: {
      const text = (template || DEFAULT_WEBHOOK_BODY).replace(PLACEHOLDER, (_, name: string) => jsonInner((all as Record<string, string>)[name] ?? ''));
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new DeliveryError('JSON-Vorlage ergibt kein gültiges JSON (Platzhalter in Anführungszeichen setzen)');
      }
    }
  }
}

async function webhook(ch: Channel, r: Rendered, m: Message, timeoutMs: number): Promise<void> {
  const preset = (ch.config.preset ?? 'custom') as WebhookPreset;
  const url = ch.secrets.url ?? '';
  const body = webhookBody(preset, ch.config.body, r, m);
  try {
    await post(url, body, {
      method: preset === 'custom' ? (ch.config.method ?? 'POST') : 'POST',
      headers: preset === 'custom' ? headers(ch.secrets.headers) : {},
      timeoutMs,
    });
  } catch (e) {
    // the URL usually contains the secret (Discord, Slack, HA): keep it out of messages
    const u = (() => {
      try {
        return new URL(url);
      } catch {
        return undefined;
      }
    })();
    let msg = e instanceof Error ? e.message : String(e);
    if (u) msg = msg.replaceAll(url, `${u.origin}/…`).replaceAll(u.pathname, '/…');
    throw new DeliveryError(msg);
  }
}

export async function deliver(ch: Channel, r: Rendered, m: Message, timeoutMs = 15_000): Promise<void> {
  switch (ch.type) {
    case 'telegram':
      return telegram(ch, r, m, timeoutMs);
    case 'email':
      return email(ch, r, timeoutMs);
    case 'webhook':
      return webhook(ch, r, m, timeoutMs);
  }
}

export type Template = NotifyTemplate;
