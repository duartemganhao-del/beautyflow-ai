import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test(
  'RBAC store isolation: registerClinicAccount, listClinicsForUser, and WhatsApp activation',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const originalCwd = process.cwd();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'beautyflow-store-test-'));
    const previousAdminEmail = process.env.ADMIN_EMAIL;
    const previousAdminPassword = process.env.ADMIN_PASSWORD;
    process.env.ADMIN_EMAIL = 'admin@test.local';
    process.env.ADMIN_PASSWORD = 'test-password';
    process.chdir(tmpDir);

  try {
    const store = (await import(`./store.ts?t=${Date.now()}`)) as typeof import('./store.ts');

    const admin = await store.getAdminUser();
    assert.equal(admin.role, 'admin');
    assert.equal(admin.email, 'admin@test.local');

    // Register a new isolated clinic client account
    const { user: clientUser, tenant: clientTenant } = await store.registerClinicAccount({
      email: 'contato@esteticalisboa.pt',
      password: 'Password123!',
      clinicName: 'Estética Lisboa Premium',
      whatsappNumber: '+351 919 888 777',
    });

    assert.equal(clientUser.role, 'clinic');
    assert.deepEqual(clientUser.clinicIds, [clientTenant.id]);
    assert.equal(clientTenant.clinic.name, 'Estética Lisboa Premium');
    assert.equal(clientTenant.clinic.whatsappDisplayNumber, '+351 919 888 777');
    assert.equal(clientTenant.clinic.whatsappActive, false);
    assert.equal(clientTenant.appointments.length, 0);
    assert.equal(clientTenant.leads.length, 0);

    // Clinic user only sees their own clinic
    const clientClinics = await store.listClinicsForUser(clientUser);
    assert.equal(clientClinics.length, 1);
    assert.equal(clientClinics[0].id, clientTenant.id);

    // Admin sees the registered clinic
    const adminClinics = await store.listClinicsForUser(admin);
    assert.equal(adminClinics.length, 1);
    assert.equal(adminClinics[0].id, clientTenant.id);

    // Clinic role cannot self-activate or overwrite Meta Phone Number ID via updateTenantClinic
    const attemptedEscalation = await store.updateTenantClinic(
      clientTenant.id,
      {
        ...clientTenant.clinic,
        name: 'Estética Lisboa Premium Editada',
        whatsappActive: true,
        whatsappPhoneNumberId: 'FAKE_ID_999',
      },
      false
    );
    assert.equal(attemptedEscalation.clinic.name, 'Estética Lisboa Premium Editada');
    assert.equal(attemptedEscalation.clinic.whatsappActive, false);
    assert.equal(attemptedEscalation.clinic.whatsappPhoneNumberId, undefined);

    // Clinic can update its display WhatsApp number without self-activating
    const updatedDisplay = await store.updateClinicDisplayWhatsAppNumber(
      clientTenant.id,
      '+351 910 111 222'
    );
    assert.equal(updatedDisplay?.clinic.whatsappDisplayNumber, '+351 910 111 222');
    assert.equal(updatedDisplay?.clinic.whatsappActive, false);

    // Admin can assign Phone Number ID and activate WhatsApp
    const activated = await store.updateClinicWhatsAppActivation(clientTenant.id, {
      whatsappPhoneNumberId: '482910384712345',
      whatsappActive: true,
    });
    assert.equal(activated?.clinic.whatsappPhoneNumberId, '482910384712345');
    assert.equal(activated?.clinic.whatsappActive, true);

    // Routing by Meta phone_number_id resolves to the activated clinic tenant
    const routed = await store.findTenantByPhoneNumberId('482910384712345');
    assert.equal(routed.id, clientTenant.id);
  } finally {
    process.chdir(originalCwd);
    if (previousAdminEmail === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = previousAdminEmail;
    if (previousAdminPassword === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = previousAdminPassword;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
