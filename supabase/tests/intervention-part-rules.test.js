import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availablePartQuantity, canEditInterventionPart, GUADELOUPE_BASE_ID } from '../../src/lib/interventionPartRules.ts';

test('Guadeloupe scope uses the verified base identity', () => {
  assert.equal(GUADELOUPE_BASE_ID, '550e8400-e29b-41d4-a716-446655440002');
});
test('a technician may change only their own pending managed pieces', () => {
  const part = { id: 'part', approvalManaged: true, approvalStatus: 'pending', requestedBy: 'technician' };
  assert.equal(canEditInterventionPart(part, 'technician'), true);
  assert.equal(canEditInterventionPart(part, 'another-technician'), false);
});
test('validated and rejected managed pieces stay immutable even for the reviewer', () => {
  for (const approvalStatus of ['approved', 'rejected']) {
    assert.equal(canEditInterventionPart({ id: 'part', approvalManaged: true, approvalStatus }, 'chef', true), false);
  }
});
test('pending reservations reduce availability without changing physical quantity', () => {
  const stock = 10;
  assert.equal(availablePartQuantity(stock, [{ quantity: 3, status: 'active' }, { quantity: 5, status: 'released' }]), 7);
  assert.equal(stock, 10);
});
test('editing a pending piece does not subtract its own reservation twice', () => {
  assert.equal(availablePartQuantity(10, [
    { quantity: 3, status: 'active', intervention_part_id: 'own-part' },
    { quantity: 2, status: 'active', intervention_part_id: 'other-part' },
  ], ['own-part']), 8);
});
test('historical and other-base pieces retain their editing behavior', () => {
  assert.equal(canEditInterventionPart({ id: 'legacy', approvalManaged: false, approvalStatus: 'approved' }, 'technician'), true);
});