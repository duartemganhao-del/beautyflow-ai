import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_APPOINTMENTS, DEFAULT_CLINIC } from '../data/defaultClinic.ts';
import {
  calculateMetaCostEstimate,
  findExternalBusyConflict,
  formatUtcAsClinicLocal,
  hasAppointmentConflict,
  isWithinClinicHours,
  resolveUpcomingWeekdayDate,
  validateBookingRequest,
  zonedLocalToUtcMs,
} from './scheduling.ts';

test('isWithinClinicHours allows valid weekday slot within 09:00-19:30', () => {
  // 2026-11-20 is Friday
  const result = isWithinClinicHours(DEFAULT_CLINIC, '2026-11-20', '15:00', 60);
  assert.equal(result.valid, true);
});

test('isWithinClinicHours rejects Sunday when closed', () => {
  // 2026-11-22 is Sunday
  const result = isWithinClinicHours(DEFAULT_CLINIC, '2026-11-22', '10:00', 30);
  assert.equal(result.valid, false);
  assert.match(result.reason ?? '', /encerrada/i);
});

test('isWithinClinicHours rejects Saturday slot that finishes after 14:00', () => {
  // 2026-11-21 is Saturday (closes 14:00)
  const result = isWithinClinicHours(DEFAULT_CLINIC, '2026-11-21', '13:30', 60);
  assert.equal(result.valid, false);
  assert.match(result.reason ?? '', /14:00/);
});

test('hasAppointmentConflict detects active Pendente conflict and ignores Cancelado', () => {
  const conflict = hasAppointmentConflict(
    DEFAULT_APPOINTMENTS,
    '2026-11-20',
    '10:30',
    'Limpeza de Pele Profunda com HidraFacial'
  );
  assert.ok(conflict);

  const cancelledList = DEFAULT_APPOINTMENTS.map((a) =>
    a.id === 'apt-101' ? { ...a, status: 'Cancelado' as const } : a
  );
  const noConflict = hasAppointmentConflict(
    cancelledList,
    '2026-11-20',
    '10:30',
    'Limpeza de Pele Profunda com HidraFacial'
  );
  assert.equal(noConflict, undefined);
});

test('validateBookingRequest rejects conflicting slot and accepts open slot', () => {
  const bad = validateBookingRequest(DEFAULT_CLINIC, DEFAULT_APPOINTMENTS, {
    serviceName: 'Limpeza de Pele Profunda com HidraFacial',
    date: '2026-11-20',
    time: '10:30',
    clientName: 'Beatriz Gomes',
    clientPhone: '+351 911 222 333',
  });
  assert.equal(bad.valid, false);

  const good = validateBookingRequest(DEFAULT_CLINIC, DEFAULT_APPOINTMENTS, {
    serviceName: 'Drenagem Linfática Manual',
    date: '2026-11-20',
    time: '15:00',
    clientName: 'Beatriz Gomes',
    clientPhone: '+351 911 222 333',
  });
  assert.equal(good.valid, true);
  assert.equal(good.matchedService?.id, 'srv-6');
});

test('resolveUpcomingWeekdayDate resolves sexta-feira from Tuesday 2026-11-17', () => {
  const friday = resolveUpcomingWeekdayDate('para sexta-feira às 15:00', '2026-11-17');
  assert.equal(friday, '2026-11-20');
});

test('calculateMetaCostEstimate applies 1000 free monthly service quota', () => {
  const underQuota = calculateMetaCostEstimate(450, 40);
  assert.equal(underQuota.billableServiceConversations, 0);
  assert.equal(underQuota.serviceCostEur, 0);
  assert.equal(underQuota.followUpCostEur, 2.2);

  const overQuota = calculateMetaCostEstimate(1200, 100);
  assert.equal(overQuota.billableServiceConversations, 200);
  assert.equal(overQuota.serviceCostEur, 6);
  assert.equal(overQuota.followUpCostEur, 5.5);
  assert.equal(overQuota.totalEstimatedCostEur, 11.5);
});

test('zonedLocalToUtcMs converts Lisbon local time across winter and summer time', () => {
  // Inverno: Lisboa = UTC+0
  assert.equal(
    new Date(zonedLocalToUtcMs('2026-11-20', '15:00')!).toISOString(),
    '2026-11-20T15:00:00.000Z'
  );
  // Verão: Lisboa = UTC+1
  assert.equal(
    new Date(zonedLocalToUtcMs('2026-07-10', '15:00')!).toISOString(),
    '2026-07-10T14:00:00.000Z'
  );
  assert.deepEqual(formatUtcAsClinicLocal(Date.parse('2026-07-10T14:00:00.000Z')), {
    date: '2026-07-10',
    time: '15:00',
  });
  assert.equal(zonedLocalToUtcMs('2026-13-40', '15:00'), null);
});

test('findExternalBusyConflict detects overlap using the service duration', () => {
  const busy = [
    { start: '2026-11-20T15:30:00.000Z', end: '2026-11-20T16:00:00.000Z', summary: 'Reunião' },
  ];
  assert.ok(findExternalBusyConflict(busy, '2026-11-20', '15:00', 60));
  assert.equal(findExternalBusyConflict(busy, '2026-11-20', '15:00', 30), undefined);
  assert.equal(findExternalBusyConflict(busy, '2026-11-20', '16:00', 60), undefined);
  assert.equal(findExternalBusyConflict(undefined, '2026-11-20', '15:00', 60), undefined);
});

test('validateBookingRequest rejects slots busy in the external agenda without leaking the title', () => {
  const busy = [
    { start: '2026-11-20T15:30:00.000Z', end: '2026-11-20T16:00:00.000Z', summary: 'Consulta Sra. X' },
  ];
  const input = {
    serviceName: 'Drenagem Linfática Manual',
    date: '2026-11-20',
    time: '15:00',
    clientName: 'Beatriz Gomes',
    clientPhone: '+351 911 222 333',
  };
  const rejected = validateBookingRequest(DEFAULT_CLINIC, DEFAULT_APPOINTMENTS, input, busy);
  assert.equal(rejected.valid, false);
  assert.match(rejected.error ?? '', /entre as 15:30 e as 16:00/);
  assert.doesNotMatch(rejected.error ?? '', /Sra\. X/);

  const accepted = validateBookingRequest(DEFAULT_CLINIC, DEFAULT_APPOINTMENTS, {
    ...input,
    time: '16:00',
  }, busy);
  assert.equal(accepted.valid, true);
});
