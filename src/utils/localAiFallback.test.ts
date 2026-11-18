import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_APPOINTMENTS, DEFAULT_CLINIC, DEFAULT_LEADS } from '../data/defaultClinic.ts';
import {
  detectClinicalEscalation,
  generateLocalFallbackReply,
  generateLocalFollowupMessage,
} from './localAiFallback.ts';

test('detectClinicalEscalation triggers on bleeding spot and pregnancy', () => {
  const bleeding = detectClinicalEscalation(
    'Tenho uma mancha escura a sangrar no rosto, que tratamento recomendam?'
  );
  assert.equal(bleeding.escalated, true);

  const pregnant = detectClinicalEscalation('Posso fazer radiofrequência estando grávida?');
  assert.equal(pregnant.escalated, true);

  const normalPrice = detectClinicalEscalation('Quais são os preços da limpeza de pele e laser?');
  assert.equal(normalPrice.escalated, false);
});

test('generateLocalFallbackReply handles clinical block with human escalation', () => {
  const res = generateLocalFallbackReply(
    [
      {
        role: 'user',
        text: 'Tenho uma mancha escura a sangrar no rosto, que tratamento recomendam?',
      },
    ],
    DEFAULT_CLINIC,
    DEFAULT_APPOINTMENTS
  );
  assert.equal(res.inspector.escalatedToHuman, true);
  assert.equal(res.inspector.detectedIntent, 'Encaminhamento Clínico');
  assert.match(res.reply, /especialista|humana/i);
});

test('generateLocalFallbackReply executes multi-turn booking into Pendente status', () => {
  const step1 = generateLocalFallbackReply(
    [
      {
        role: 'user',
        text: 'Quero marcar uma drenagem linfática para sexta-feira às 15:00',
      },
    ],
    DEFAULT_CLINIC,
    DEFAULT_APPOINTMENTS,
    '2026-11-17'
  );
  assert.equal(step1.inspector.bookingStatus, 'collecting');
  assert.equal(step1.createdAppointment, undefined);

  const step2 = generateLocalFallbackReply(
    [
      {
        role: 'user',
        text: 'Quero marcar uma drenagem linfática para sexta-feira às 15:00',
      },
      { role: 'assistant', text: step1.reply },
      { role: 'user', text: 'Chamo-me Marta Oliveira, 914556789' },
    ],
    DEFAULT_CLINIC,
    DEFAULT_APPOINTMENTS,
    '2026-11-17'
  );
  assert.equal(step2.inspector.bookingStatus, 'pending_created');
  assert.ok(step2.createdAppointment);
  assert.equal(step2.createdAppointment?.status, 'Pendente');
  assert.equal(step2.createdAppointment?.date, '2026-11-20');
  assert.equal(step2.createdAppointment?.time, '15:00');
  assert.match(step2.reply, /Pendente de confirmação/i);
});

test('generateLocalFollowupMessage builds formal PT-PT message for lead', () => {
  const msg = generateLocalFollowupMessage(DEFAULT_CLINIC, DEFAULT_LEADS[0]);
  assert.match(msg, /Mariana/);
  assert.match(msg, /Clínica Aurora/);
  assert.match(msg, /Depilação a Laser/);
});
