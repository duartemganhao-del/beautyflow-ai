import crypto from 'node:crypto';
import { normalizeText } from './scheduling.ts';

export interface ParsedMetaInboundMessage {
  phoneNumberId: string;
  wamid: string;
  from: string;
  senderName: string;
  text: string;
  timestamp: string;
}

export function verifyMetaSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  appSecret: string | undefined
): boolean {
  if (!appSecret || appSecret.trim() === '') {
    return true;
  }
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }

  const expectedHex = crypto
    .createHmac('sha256', appSecret.trim())
    .update(rawBody)
    .digest('hex');

  const providedHex = signatureHeader.slice('sha256='.length).trim();
  if (expectedHex.length !== providedHex.length) {
    return false;
  }

  try {
    return crypto.timingSafeEqual(
      Buffer.from(expectedHex, 'hex'),
      Buffer.from(providedHex, 'hex')
    );
  } catch {
    return false;
  }
}

export function extractMetaWebhookMessages(
  payload: unknown
): ParsedMetaInboundMessage[] {
  if (!payload || typeof payload !== 'object') return [];
  const root = payload as Record<string, unknown>;
  if (!Array.isArray(root.entry)) return [];

  const results: ParsedMetaInboundMessage[] = [];

  for (const entry of root.entry) {
    if (!entry || typeof entry !== 'object') continue;
    const changes = (entry as Record<string, unknown>).changes;
    if (!Array.isArray(changes)) continue;

    for (const change of changes) {
      if (!change || typeof change !== 'object') continue;
      const value = (change as Record<string, unknown>).value as
        | Record<string, unknown>
        | undefined;
      if (!value || typeof value !== 'object') continue;

      const metadata = value.metadata as Record<string, unknown> | undefined;
      const phoneNumberId =
        typeof metadata?.phone_number_id === 'string'
          ? metadata.phone_number_id
          : '';

      const contacts = Array.isArray(value.contacts) ? value.contacts : [];
      const contactNameMap = new Map<string, string>();
      for (const c of contacts) {
        if (!c || typeof c !== 'object') continue;
        const contactObj = c as Record<string, unknown>;
        const waId = typeof contactObj.wa_id === 'string' ? contactObj.wa_id : '';
        const profile = contactObj.profile as Record<string, unknown> | undefined;
        const name = typeof profile?.name === 'string' ? profile.name : '';
        if (waId && name) {
          contactNameMap.set(waId, name);
        }
      }

      const messages = Array.isArray(value.messages) ? value.messages : [];
      for (const msg of messages) {
        if (!msg || typeof msg !== 'object') continue;
        const m = msg as Record<string, unknown>;
        const from = typeof m.from === 'string' ? m.from : '';
        const wamid = typeof m.id === 'string' ? m.id : `wamid-${Date.now()}`;
        const timestamp =
          typeof m.timestamp === 'string'
            ? m.timestamp
            : String(Math.floor(Date.now() / 1000));

        let text = '';
        if (m.type === 'text' && m.text && typeof m.text === 'object') {
          const body = (m.text as Record<string, unknown>).body;
          if (typeof body === 'string') text = body.trim();
        } else if (m.type === 'button' && m.button && typeof m.button === 'object') {
          const btnText = (m.button as Record<string, unknown>).text;
          if (typeof btnText === 'string') text = btnText.trim();
        }

        if (from && text) {
          results.push({
            phoneNumberId,
            wamid,
            from,
            senderName: contactNameMap.get(from) || `Cliente WhatsApp (${from.slice(-4)})`,
            text,
            timestamp,
          });
        }
      }
    }
  }

  return results;
}

const OPT_OUT_EXACT_OR_PHRASES = [
  'parar',
  'stop',
  'sair',
  'nao contactar',
  'nao voltar a contactar',
  'cancelar mensagens',
  'remover contacto',
  'unsubscribe',
];

export function isRgpdOptOutMessage(text: string): boolean {
  const norm = normalizeText(text).replace(/[!?.]/g, '').trim();
  if (!norm) return false;
  return OPT_OUT_EXACT_OR_PHRASES.some(
    (phrase) => norm === phrase || norm.startsWith(`${phrase} `)
  );
}
