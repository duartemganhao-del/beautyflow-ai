import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  extractMetaWebhookMessages,
  isRgpdOptOutMessage,
  verifyMetaSignature,
} from './whatsappWebhook.ts';

test('verifyMetaSignature validates correct HMAC-SHA256 header and rejects invalid', () => {
  const secret = 'my_meta_app_secret';
  const body = JSON.stringify({ object: 'whatsapp_business_account' });
  const digest = crypto.createHmac('sha256', secret).update(body).digest('hex');

  assert.equal(verifyMetaSignature(body, `sha256=${digest}`, secret), true);
  assert.equal(verifyMetaSignature(body, 'sha256=deadbeef', secret), false);
  assert.equal(verifyMetaSignature(body, undefined, secret), false);
  assert.equal(verifyMetaSignature(body, undefined, ''), true);
});

test('extractMetaWebhookMessages parses inbound text messages and ignores status events', () => {
  const payload = {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA_123',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: '99887766' },
              contacts: [{ wa_id: '351912345678', profile: { name: 'Ana Silva' } }],
              messages: [
                {
                  from: '351912345678',
                  id: 'wamid.HBgM123',
                  timestamp: '1700000000',
                  type: 'text',
                  text: { body: 'Quero saber o preço da limpeza de pele' },
                },
              ],
            },
          },
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: '99887766' },
              statuses: [{ id: 'wamid.OLD', status: 'delivered' }],
            },
          },
        ],
      },
    ],
  };

  const messages = extractMetaWebhookMessages(payload);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].from, '351912345678');
  assert.equal(messages[0].senderName, 'Ana Silva');
  assert.equal(messages[0].phoneNumberId, '99887766');
  assert.equal(messages[0].text, 'Quero saber o preço da limpeza de pele');
});

test('isRgpdOptOutMessage detects PT/EN opt-out commands without false positives', () => {
  assert.equal(isRgpdOptOutMessage('PARAR'), true);
  assert.equal(isRgpdOptOutMessage('Não contactar!'), true);
  assert.equal(isRgpdOptOutMessage('STOP'), true);
  assert.equal(isRgpdOptOutMessage('Quero marcar para sexta-feira'), false);
});
