import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEmployeeFte } from './employee-form-values';
import { displaySkillLabel } from '@/shared/skill-label';

test('FTE input accepts Turkish comma and dot decimals while enforcing the supported range and precision', () => {
  assert.equal(parseEmployeeFte('0,04'), 0.04);
  assert.equal(parseEmployeeFte('0.5'), 0.5);
  assert.equal(parseEmployeeFte('1,00'), 1);
  for (const value of ['', '0', '0,001', '1,01', '1,2,3', 'abc']) assert.equal(parseEmployeeFte(value), undefined);
});

test('skill identifiers remain recognizable while human-readable labels display naturally', () => {
  assert.equal(displaySkillLabel('ACLS'), 'ACLS');
  assert.equal(displaySkillLabel('YOĞUN BAKIM'), 'Yoğun Bakım');
});
