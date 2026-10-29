const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateEmployeeImportRows } = require('../dist/modules/workforce/domain/employee-import');

const mapping = { fullName: 0, profession: 1, skills: 2, fte: 3, department: 4 };
const departments = [{ id: 'dept-a', name: 'Emergency' }];

test('valid rows map normalized employee fields and an existing same-workspace department', () => {
  const result = validateEmployeeImportRows(
    [{ sourceRow: 2, cells: [' Ada Lovelace ', 'nurse', 'acls; bls, ICU', '0,8', ' emergency '] }],
    mapping,
    [],
    departments,
  );
  assert.deepEqual(result, [{
    sourceRow: 2,
    status: 'READY',
    employee: { fullName: 'Ada Lovelace', profession: 'NURSE', skills: ['ACLS', 'BLS', 'ICU'], fte: 0.8, departmentId: 'dept-a' },
    errorCodes: [],
  }]);
});

test('formula-like mapped values and invalid workforce fields become safe row errors', () => {
  const result = validateEmployeeImportRows([
    { sourceRow: 2, cells: [' =HYPERLINK("https://x")', 'NURSE', '', '1', 'Emergency'] },
    { sourceRow: 3, cells: ['Bad profession', 'CEO', 'unsafe<script>', '2', 'Unknown'] },
  ], mapping, [], departments);
  assert.equal(result[0].status, 'INVALID');
  assert.ok(result[0].errorCodes.includes('FORMULA_LIKE_VALUE'));
  assert.equal(result[0].employee, undefined);
  assert.deepEqual(result[1].errorCodes.sort(), ['DEPARTMENT_NOT_FOUND', 'FTE_INVALID', 'PROFESSION_INVALID', 'SKILLS_INVALID']);
});

test('workspace and in-file full-name duplicates are all skipped without choosing a winner', () => {
  const result = validateEmployeeImportRows([
    { sourceRow: 2, cells: ['Existing Person', 'NURSE', '', '1', ''] },
    { sourceRow: 3, cells: ['  ADA LOVELACE ', 'NURSE', '', '1', ''] },
    { sourceRow: 4, cells: ['Ada Lovelace', 'DOCTOR', '', '0.5', ''] },
    { sourceRow: 5, cells: ['New Person', 'NURSE', '', '1', ''] },
  ], mapping, [{ fullName: ' existing   person ' }], departments);
  assert.deepEqual(result.map((row) => row.status), ['DUPLICATE', 'DUPLICATE', 'DUPLICATE', 'READY']);
  assert.ok(result.slice(0, 3).every((row) => row.errorCodes.includes(row.sourceRow === 2 ? 'DUPLICATE_IN_WORKSPACE' : 'DUPLICATE_IN_FILE')));
});

test('blank rows are ignored and source row numbers stay intact', () => {
  const result = validateEmployeeImportRows([
    { sourceRow: 2, cells: ['', '', '', '', ''] },
    { sourceRow: 7, cells: ['New Person', 'NURSE', '', '1', ''] },
  ], mapping, [], departments);
  assert.deepEqual(result.map(({ sourceRow }) => sourceRow), [7]);
});

test('a formula in an unmapped XLSX column still invalidates the source row', () => {
  const result = validateEmployeeImportRows([
    { sourceRow: 2, cells: ['Safe Name', 'NURSE', ''], formulaColumns: [2] },
  ], { fullName: 0, profession: 1 }, [], []);
  assert.equal(result[0].status, 'INVALID');
  assert.deepEqual(result[0].errorCodes, ['FORMULA_CELL_NOT_ALLOWED']);
});

test('ambiguous department names after normalization are reported instead of resolving arbitrarily', () => {
  const result = validateEmployeeImportRows([
    { sourceRow: 2, cells: ['Safe Name', 'NURSE', '', '1', 'ICU'] },
  ], mapping, [], [{ id: 'dept-a', name: 'ICU' }, { id: 'dept-b', name: 'ıcu' }]);
  assert.equal(result[0].status, 'INVALID');
  assert.deepEqual(result[0].errorCodes, ['DEPARTMENT_AMBIGUOUS']);
});
