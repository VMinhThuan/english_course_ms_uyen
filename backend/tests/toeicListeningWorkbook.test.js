import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import {
  buildLessonsFromRows,
  parseDayLabel,
  parseWorkbookBuffer,
  validateCompleteToeicListeningDaySet,
} from '../src/utils/toeicListeningWorkbook.js';

const header = ['DAY', 'SCRIPT', 'DỊCH NGHĨA SONG NGỮ', 'TỪ VỰNG & CỤM TỪ QUAN TRỌNG'];

test('parses day number, question range, and TOEIC part without losing Unicode', () => {
  assert.deepEqual(parseDayLabel('Day 14\n(71–73)'), {
    dayNumber: 14,
    questionStart: 71,
    questionEnd: 73,
    toeicPart: 4,
  });
  const lessons = buildLessonsFromRows([
    header,
    ['Day 1\n(32–34)', '• hello\n• world', '• hello\n→ xin chào', '• work of art: tác phẩm nghệ thuật'],
  ], { 1: { audioUrl: 'https://storage.example.test/Day%201.mp3' } });
  assert.equal(lessons[0].script, '• hello\n• world');
  assert.equal(lessons[0].bilingualTranslation, '• hello\n→ xin chào');
  assert.equal(lessons[0].toeicPart, 3);
});

test('rejects invalid question ranges and accepts only lexical integer day labels', () => {
  assert.equal(parseDayLabel('Day 1 (31–34)'), null);
  assert.equal(parseDayLabel('Day 1 (70–71)'), null);
  assert.equal(parseDayLabel('Day 1 (101–102)'), null);
  assert.equal(parseDayLabel('Day 1 (34–32)'), null);
  assert.equal(parseDayLabel('Day 1.0 (32–34)'), null);
});

test('rejects duplicate days and missing audio references', () => {
  const row = ['Day 1 (32–34)', 'script', 'dịch', 'từ vựng'];
  assert.throws(() => buildLessonsFromRows([header, row, row], { 1: { audioUrl: '/audio/Day%201.mp3' } }), /bị trùng/);
  assert.throws(() => buildLessonsFromRows([header, row], {}), /thiếu audioUrl/i);
  assert.throws(() => buildLessonsFromRows([header, row], { 1: { audioUrl: 'https://' } }), /thiếu audioUrl/i);
});

test('can disable local audio references for production seed validation', () => {
  const row = ['Day 1 (32–34)', 'script', 'dịch', 'từ vựng'];
  assert.throws(
    () => buildLessonsFromRows([header, row], { 1: { audioUrl: '/audio/Day%201.mp3' } }, { allowLocalAudio: false }),
    /thiếu audioUrl/i,
  );
});

test('requires the seed input to contain exactly Day 1 through Day 23', () => {
  const lessons = Array.from({ length: 23 }, (_, index) => ({ dayNumber: index + 1 }));
  assert.equal(validateCompleteToeicListeningDaySet(lessons), lessons);
  assert.throws(
    () => validateCompleteToeicListeningDaySet(lessons.slice(0, 22)),
    /chính xác Day 1–23.*Thiếu: 23/,
  );
});

test('reads shared strings and multiline cells from a minimal xlsx workbook', () => {
  const workbook = zipSync({
    'xl/sharedStrings.xml': strToU8('<?xml version="1.0"?><sst><si><t>DAY</t></si><si><t>Day 1 (32–34)</t></si><si><t>Script\nUnicode: Đúng</t></si><si><t>Dịch</t></si><si><t>Từ vựng</t></si></sst>'),
    'xl/worksheets/sheet1.xml': strToU8('<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" t="s"><v>2</v></c><c r="C2" t="s"><v>3</v></c><c r="D2" t="s"><v>4</v></c></row></sheetData></worksheet>'),
  });
  const rows = parseWorkbookBuffer(workbook);
  assert.equal(rows[1][1], 'Script\nUnicode: Đúng');
  assert.equal(rows[1][3], 'Từ vựng');
});

test('resolves the first workbook sheet through relationships and preserves inline rich text', () => {
  const workbook = zipSync({
    'xl/workbook.xml': strToU8('<?xml version="1.0"?><workbook><sheets><sheet name="Data" sheetId="1" r:id="rId2"/><sheet name="Cover" sheetId="2" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0"?><Relationships><Relationship Id="rId1" Target="worksheets/cover.xml"/><Relationship Id="rId2" Target="worksheets/data.xml"/></Relationships>'),
    'xl/worksheets/cover.xml': strToU8('<?xml version="1.0"?><worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>Cover</t></is></c></row></sheetData></worksheet>'),
    'xl/worksheets/data.xml': strToU8('<?xml version="1.0"?><worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>DAY</t><t> (continued)</t></is></c></row></sheetData></worksheet>'),
  });
  assert.deepEqual(parseWorkbookBuffer(workbook), [['DAY (continued)']]);
});

test('reads namespace-prefixed Excel worksheet tags', () => {
  const workbook = zipSync({
    'xl/worksheets/sheet1.xml': strToU8('<?xml version="1.0"?><x:worksheet xmlns:x="urn:test"><x:sheetData><x:row><x:c r="A1" t="str"><x:v>DAY</x:v></x:c></x:row></x:sheetData></x:worksheet>'),
  });
  assert.deepEqual(parseWorkbookBuffer(workbook), [['DAY']]);
});
