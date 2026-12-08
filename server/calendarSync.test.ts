import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CLINIC } from '../src/data/defaultClinic.ts';
import type { Appointment } from '../src/types.ts';
import {
  buildClinicIcsFeed,
  calendarFeedTokenMatches,
  generateCalendarFeedToken,
  getExternalBusySlots,
  googleEventIdForAppointment,
  normalizeIcsUrl,
  upsertConfirmedAppointmentEvent,
} from './calendarSync.ts';

const SAMPLE_ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  // Evento de dia inteiro (2 dias)
  'BEGIN:VEVENT',
  'UID:allday-1',
  'DTSTAMP:20261201T000000Z',
  'DTSTART;VALUE=DATE:20261215',
  'DTEND;VALUE=DATE:20261217',
  'SUMMARY:Férias',
  'END:VEVENT',
  // Recorrente seg/qua 14:00-15:00, sem a quarta 09/12, e a segunda 14/12 movida para as 16:00
  'BEGIN:VEVENT',
  'UID:weekly-1',
  'DTSTAMP:20261201T000000Z',
  'DTSTART;TZID=Europe/Lisbon:20261207T140000',
  'DTEND;TZID=Europe/Lisbon:20261207T150000',
  'RRULE:FREQ=WEEKLY;BYDAY=MO,WE',
  'EXDATE;TZID=Europe/Lisbon:20261209T140000',
  'SUMMARY:Reunião de equipa',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:weekly-1',
  'RECURRENCE-ID;TZID=Europe/Lisbon:20261214T140000',
  'DTSTAMP:20261201T000000Z',
  'DTSTART;TZID=Europe/Lisbon:20261214T160000',
  'DTEND;TZID=Europe/Lisbon:20261214T170000',
  'SUMMARY:Reunião de equipa (movida)',
  'END:VEVENT',
  // Livre (TRANSPARENT), cancelado e evento escrito pelo próprio BeautyFlow: ignorados
  'BEGIN:VEVENT',
  'UID:free-1',
  'DTSTAMP:20261201T000000Z',
  'DTSTART:20261210T100000Z',
  'DTEND:20261210T110000Z',
  'TRANSP:TRANSPARENT',
  'SUMMARY:Lembrete',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:cancelled-1',
  'DTSTAMP:20261201T000000Z',
  'DTSTART:20261210T120000Z',
  'DTEND:20261210T130000Z',
  'STATUS:CANCELLED',
  'SUMMARY:Cancelado',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:bf-1',
  'DTSTAMP:20261201T000000Z',
  'DTSTART:20261211T100000Z',
  'DTEND:20261211T110000Z',
  'SUMMARY:[BeautyFlow] Peeling — Ana',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

test('normalizeIcsUrl accepts webcal/https and rejects private hosts', () => {
  assert.equal(
    normalizeIcsUrl('webcal://p01-caldav.icloud.com/published/2/abc'),
    'https://p01-caldav.icloud.com/published/2/abc'
  );
  assert.equal(normalizeIcsUrl('ftp://example.com/a.ics'), null);
  assert.equal(normalizeIcsUrl('http://localhost:3000/a.ics'), null);
  assert.equal(normalizeIcsUrl('http://169.254.169.254/latest'), null);
  assert.equal(normalizeIcsUrl('http://192.168.1.10/a.ics'), null);
  assert.equal(normalizeIcsUrl('http://[::1]/a.ics'), null);
  assert.equal(normalizeIcsUrl(''), null);
});

test('getExternalBusySlots expands recurring events, all-day events and uses a 2-minute cache', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = (async () => {
    fetchCount += 1;
    return new Response(SAMPLE_ICS, { status: 200, headers: { 'Content-Type': 'text/calendar' } });
  }) as typeof fetch;

  try {
    const url = 'https://calendar.example.com/clinic-test.ics';
    const slots = await getExternalBusySlots(url, '2026-12-08', '2026-12-20');

    assert.deepEqual(
      slots.map((slot) => [slot.start, slot.end, slot.summary]),
      [
        ['2026-12-14T16:00:00.000Z', '2026-12-14T17:00:00.000Z', 'Reunião de equipa (movida)'],
        ['2026-12-15T00:00:00.000Z', '2026-12-17T00:00:00.000Z', 'Férias'],
        ['2026-12-16T14:00:00.000Z', '2026-12-16T15:00:00.000Z', 'Reunião de equipa'],
      ]
    );

    await getExternalBusySlots(url, '2026-12-08', '2026-12-20');
    assert.equal(fetchCount, 1, 'second call within 2 minutes must use the cache');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('getExternalBusySlots returns an empty list when the .ics cannot be read', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('Not found', { status: 404 })) as typeof fetch;
  try {
    const slots = await getExternalBusySlots(
      'https://calendar.example.com/missing.ics',
      '2026-12-08',
      '2026-12-20'
    );
    assert.deepEqual(slots, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

const confirmedAppointment: Appointment = {
  id: 'apt-1',
  clientName: 'Ana Silva, Lda',
  clientPhone: '351912345678',
  serviceId: 'srv-1',
  serviceName: 'Limpeza de Pele',
  durationMinutes: 0,
  priceEur: 60,
  date: '2026-07-10',
  time: '15:00',
  origin: 'Manual',
  status: 'Confirmado',
  notes: 'Pele sensível; trazer exames',
  createdAt: '2026-07-01T10:00:00.000Z',
};

test('buildClinicIcsFeed exports only confirmed appointments as valid iCalendar', () => {
  const feed = buildClinicIcsFeed('clinic-1', DEFAULT_CLINIC, [
    confirmedAppointment,
    { ...confirmedAppointment, id: 'apt-2', status: 'Pendente' },
    { ...confirmedAppointment, id: 'apt-3', status: 'Cancelado' },
  ]);

  assert.ok(feed.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(feed.endsWith('END:VCALENDAR\r\n'));
  assert.equal(feed.match(/BEGIN:VEVENT/g)?.length, 1);
  // 15:00 em Lisboa no verão = 14:00 UTC; duração 0 → 60 minutos por omissão
  assert.match(feed, /DTSTART:20260710T140000Z/);
  assert.match(feed, /DTEND:20260710T150000Z/);
  assert.match(feed, /SUMMARY:\[BeautyFlow\] Limpeza de Pele — Ana Silva\\, Lda/);
  assert.match(feed, /Telemóvel: \+351912345678/);
  for (const line of feed.split('\r\n')) {
    assert.ok(Buffer.byteLength(line) <= 75, `line too long: ${line}`);
  }
});

test('calendar feed tokens and Google event IDs', () => {
  const token = generateCalendarFeedToken();
  assert.ok(token.length >= 32);
  assert.equal(calendarFeedTokenMatches(token, token), true);
  assert.equal(calendarFeedTokenMatches(token, `${token}x`), false);
  assert.equal(calendarFeedTokenMatches(token, undefined), false);
  assert.equal(calendarFeedTokenMatches(undefined, ''), false);

  const eventId = googleEventIdForAppointment('clinic-1', 'apt-1');
  assert.match(eventId, /^[a-v0-9]{5,1024}$/);
  assert.equal(eventId, googleEventIdForAppointment('clinic-1', 'apt-1'));
  assert.notEqual(eventId, googleEventIdForAppointment('clinic-2', 'apt-1'));
});

test('upsertConfirmedAppointmentEvent skips when not configured and never duplicates', async () => {
  const previous = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  try {
    const noCalendar = await upsertConfirmedAppointmentEvent('clinic-1', DEFAULT_CLINIC, confirmedAppointment);
    assert.equal(noCalendar.status, 'skipped');

    const noCredentials = await upsertConfirmedAppointmentEvent(
      'clinic-1',
      { ...DEFAULT_CLINIC, googleCalendarId: 'clinica@gmail.com' },
      confirmedAppointment
    );
    assert.equal(noCredentials.status, 'skipped');
    assert.match(noCredentials.message, /GOOGLE_SERVICE_ACCOUNT_JSON/);

    const alreadySynced = await upsertConfirmedAppointmentEvent(
      'clinic-1',
      { ...DEFAULT_CLINIC, googleCalendarId: 'clinica@gmail.com' },
      { ...confirmedAppointment, externalEventId: 'bfexisting' }
    );
    assert.equal(alreadySynced.status, 'already_synced');
    assert.equal(alreadySynced.eventId, 'bfexisting');
  } finally {
    if (previous !== undefined) process.env.GOOGLE_SERVICE_ACCOUNT_JSON = previous;
  }
});
