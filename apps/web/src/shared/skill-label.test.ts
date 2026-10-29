import assert from 'node:assert/strict';
import test from 'node:test';
import { displaySkillLabel, normalizeSkillLabel } from './skill-label';

test('natural Turkish skill and unit labels normalize consistently', () => {
  assert.equal(normalizeSkillLabel(' Yoğun   bakım '), 'YOĞUN BAKIM');
  assert.equal(normalizeSkillLabel('acil servis'), 'ACİL SERVİS');
  assert.equal(normalizeSkillLabel('ACLS'), 'ACLS');
});

test('skill and unit labels reject unsafe or excessively long input', () => {
  assert.equal(normalizeSkillLabel('ICU<script>'), undefined);
  assert.equal(normalizeSkillLabel('a'.repeat(65)), undefined);
});

test('normalized multiword labels display in readable title case while acronyms stay uppercase', () => {
  assert.equal(displaySkillLabel('YOĞUN BAKIM'), 'Yoğun Bakım');
  assert.equal(displaySkillLabel('ACLS'), 'ACLS');
});
