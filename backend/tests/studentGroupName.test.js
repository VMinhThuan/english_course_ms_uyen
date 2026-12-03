import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareStudentGroupIdentities,
  getStudentGroupIdentity,
  normalizeStudentGroupForStorage,
  normalizeStudentGroupName,
} from '../src/utils/studentGroupName.js';

test('student group aliases resolve to one canonical numeric group', () => {
  const aliases = ['45', ' Nhóm   45 ', 'TOEIC 45', 'lỚp 45', 'Nhóm Lớp 45', 'Nhóm 45 TOEIC'];
  const identities = aliases.map(getStudentGroupIdentity);
  assert.deepEqual(new Set(identities.map((identity) => identity.groupKey)).size, 1);
  assert.equal(identities[0].groupKey, 'group:45');
  assert.equal(identities[0].canonicalName, 'Nhóm 45');
  assert.ok(identities.every((identity) => identity.normalizationStatus === 'CANONICAL'));
});

test('unicode, case and whitespace are normalized without mutating stored group names', () => {
  const identity = getStudentGroupIdentity('\u00a0NHÓM\u2003TOEIC\t50\u00a0');
  assert.equal(identity.groupKey, 'group:50');
  assert.equal(normalizeStudentGroupName('  Lớp   TOEIC 500  Cơ bản '), 'Lớp TOEIC 500 Cơ bản');
  assert.equal(normalizeStudentGroupForStorage('  NHÓM   TOEIC 50 '), 'Nhóm 50');
  assert.equal(normalizeStudentGroupForStorage('Chưa phân nhóm'), '');
});

test('empty and unassigned aliases stay outside named groups', () => {
  for (const value of [null, undefined, '', '   ', 'none', 'không có', 'Chưa phân nhóm']) {
    assert.equal(getStudentGroupIdentity(value).groupKey, 'unassigned');
    assert.equal(getStudentGroupIdentity(value).canonicalName, 'Chưa phân nhóm');
  }
});

test('descriptive groups are preserved and ambiguous numeric strings need review', () => {
  assert.equal(getStudentGroupIdentity('test kiểm soát học viên').normalizationStatus, 'CUSTOM');
  assert.equal(getStudentGroupIdentity('Lớp TOEIC 500 Cơ bản').normalizationStatus, 'CUSTOM');
  assert.equal(getStudentGroupIdentity('Lớp TOEIC 650+ K42').normalizationStatus, 'CUSTOM');
  assert.equal(getStudentGroupIdentity('TOEIC 46 đã nghỉ học').normalizationStatus, 'NEEDS_REVIEW');
  assert.equal(getStudentGroupIdentity('Nhóm 47 Toiec').normalizationStatus, 'NEEDS_REVIEW');
  assert.notEqual(getStudentGroupIdentity('TOEIC 46 đã nghỉ học').groupKey, 'group:46');
});

test('numeric groups sort naturally and unassigned stays last', () => {
  const identities = ['Nhóm 50', 'Nhóm 9', 'Lớp TOEIC 500 Cơ bản', ''].map(getStudentGroupIdentity);
  identities.sort(compareStudentGroupIdentities);
  assert.deepEqual(identities.map((identity) => identity.canonicalName), [
    'Nhóm 9',
    'Nhóm 50',
    'Lớp TOEIC 500 Cơ bản',
    'Chưa phân nhóm',
  ]);
});
