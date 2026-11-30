import { unzipSync } from 'fflate';
import { DOMParser } from '@xmldom/xmldom';

const decoder = new TextDecoder('utf-8');

const xmlText = (bytes) => decoder.decode(bytes);

const elementsByTag = (root, tagName) => [...Array.from(root.getElementsByTagName('*'))]
  .filter((element) => (element.localName || element.nodeName.split(':').pop()) === tagName);

const firstElement = (document, tagName) => elementsByTag(document, tagName)[0] || null;

const textOf = (element) => (element?.textContent || '');

const getCellValue = (cell, sharedStrings) => {
  const type = cell.getAttribute('t');
  if (type === 'inlineStr') return elementsByTag(cell, 't').map(textOf).join('');
  const value = textOf(firstElement(cell, 'v'));
  if (type === 's') return sharedStrings[Number(value)] || '';
  return value;
};

const resolveFirstWorksheetPath = (files) => {
  const workbookBytes = files['xl/workbook.xml'];
  const relationshipsBytes = files['xl/_rels/workbook.xml.rels'];
  if (workbookBytes && relationshipsBytes) {
    const workbook = new DOMParser().parseFromString(xmlText(workbookBytes), 'text/xml');
    const relationships = new DOMParser().parseFromString(xmlText(relationshipsBytes), 'text/xml');
    const firstSheet = elementsByTag(workbook, 'sheet')[0];
    const relationshipId = firstSheet?.getAttribute('r:id') || firstSheet?.getAttribute('id');
    const relationship = elementsByTag(relationships, 'Relationship')
      .find((item) => item.getAttribute('Id') === relationshipId);
    const target = relationship?.getAttribute('Target');
    if (target) {
      const normalizedTarget = target.replace(/^\/+/, '');
      const workbookRelativeTarget = normalizedTarget.startsWith('xl/')
        ? normalizedTarget
        : `xl/${normalizedTarget}`;
      if (files[workbookRelativeTarget]) return workbookRelativeTarget;
    }
  }

  return Object.keys(files)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }))[0];
};

const columnNumber = (reference = '') => {
  const letters = String(reference).match(/^[A-Z]+/i)?.[0]?.toUpperCase() || '';
  return [...letters].reduce((total, letter) => (total * 26) + letter.charCodeAt(0) - 64, 0) - 1;
};

const parseSharedStrings = (files) => {
  const bytes = files['xl/sharedStrings.xml'];
  if (!bytes) return [];
  const document = new DOMParser().parseFromString(xmlText(bytes), 'text/xml');
  return elementsByTag(document, 'si').map((item) => (
    elementsByTag(item, 't').map(textOf).join('')
  ));
};

export const parseWorkbookBuffer = (buffer) => {
  const files = unzipSync(new Uint8Array(buffer));
  const sheetPath = resolveFirstWorksheetPath(files);
  const sheetBytes = sheetPath ? files[sheetPath] : null;
  if (!sheetBytes) throw new Error('Workbook không có sheet đầu tiên để đọc.');

  const sharedStrings = parseSharedStrings(files);
  const document = new DOMParser().parseFromString(xmlText(sheetBytes), 'text/xml');
  return elementsByTag(document, 'row').map((row) => {
    const values = [];
    for (const cell of elementsByTag(row, 'c')) {
      values[columnNumber(cell.getAttribute('r'))] = getCellValue(cell, sharedStrings);
    }
    return values.map((value) => String(value ?? ''));
  });
};

export const normalizeHeader = (value) => String(value || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/Đ/g, 'D')
  .replace(/đ/g, 'd')
  .toUpperCase()
  .replace(/[^A-Z0-9]+/g, ' ')
  .trim();

export const parseDayLabel = (value) => {
  const text = String(value || '').replace(/\r\n/g, '\n');
  const dayMatch = text.match(/\bDay\s*(\d+)(?![\d.])\b/i);
  const rangeMatch = text.match(/[（(]\s*(\d+)\s*[–—-]\s*(\d+)\s*[）)]/);
  if (!dayMatch || !rangeMatch) return null;
  const dayNumber = Number(dayMatch[1]);
  const questionStart = Number(rangeMatch[1]);
  const questionEnd = Number(rangeMatch[2]);
  if (!Number.isInteger(dayNumber) || !Number.isInteger(questionStart) || !Number.isInteger(questionEnd)) return null;
  if (questionStart < 32 || questionEnd > 100 || questionStart > questionEnd) return null;
  const toeicPart = questionStart >= 32 && questionEnd <= 70
    ? 3
    : questionStart >= 71 && questionEnd <= 100
      ? 4
      : null;
  if (!toeicPart) return null;
  return {
    dayNumber,
    questionStart,
    questionEnd,
    toeicPart,
  };
};

export const normalizeAudioManifest = (manifest = {}) => {
  const entries = Array.isArray(manifest)
    ? manifest.map((item) => [item?.dayNumber, item])
    : Object.entries(manifest);
  return new Map(entries
    .map(([key, value]) => [Number(key), typeof value === 'string' ? { audioUrl: value } : value])
    .filter(([key, value]) => Number.isInteger(key) && value
      && (typeof value.audioUrl === 'string' || typeof value.audioFilePath === 'string')));
};

const isAllowedAudioUrl = (value, { allowLocalAudio = true } = {}) => {
  if (typeof value !== 'string' || /[<>]/.test(value)) return false;
  if (value.startsWith('/')) return allowLocalAudio;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && Boolean(url.hostname);
  } catch {
    return false;
  }
};

export const buildLessonsFromRows = (rows, audioManifest, {
  allowLocalAudio = true,
  allowAudioFilePath = false,
} = {}) => {
  if (!Array.isArray(rows) || rows.length < 2) throw new Error('Workbook phải có header và ít nhất một dòng dữ liệu.');
  const header = rows[0].map(normalizeHeader);
  const column = (names) => names.map(normalizeHeader).map((name) => header.indexOf(name)).find((index) => index >= 0);
  const dayIndex = column(['DAY']);
  const scriptIndex = column(['SCRIPT']);
  const translationIndex = column(['DỊCH NGHĨA SONG NGỮ', 'DICH NGHIA SONG NGU']);
  const vocabularyIndex = column(['TỪ VỰNG & CỤM TỪ QUAN TRỌNG', 'TU VUNG CUM TU QUAN TRONG']);
  if ([dayIndex, scriptIndex, translationIndex, vocabularyIndex].some((index) => index === undefined)) {
    throw new Error('Workbook phải có đủ 4 cột DAY, SCRIPT, DỊCH NGHĨA SONG NGỮ và TỪ VỰNG & CỤM TỪ QUAN TRỌNG.');
  }

  const manifest = normalizeAudioManifest(audioManifest);
  const seenDays = new Set();
  const lessons = rows.slice(1).filter((row) => row.some((value) => String(value || '').trim())).map((row, rowOffset) => {
    const parsed = parseDayLabel(row[dayIndex]);
    if (!parsed) throw new Error(`Dòng ${rowOffset + 2}: DAY không đúng định dạng Day N (start–end).`);
    if (seenDays.has(parsed.dayNumber)) throw new Error(`Dòng ${rowOffset + 2}: Day ${parsed.dayNumber} bị trùng.`);
    seenDays.add(parsed.dayNumber);
    const script = String(row[scriptIndex] || '');
    const bilingualTranslation = String(row[translationIndex] || '');
    const vocabulary = String(row[vocabularyIndex] || '');
    if (!script.trim() || !bilingualTranslation.trim() || !vocabulary.trim()) {
      throw new Error(`Dòng ${rowOffset + 2}: Day ${parsed.dayNumber} thiếu nội dung bắt buộc.`);
    }
    const audio = manifest.get(parsed.dayNumber);
    const hasAudioFilePath = allowAudioFilePath && typeof audio?.audioFilePath === 'string' && audio.audioFilePath.trim();
    if ((!audio?.audioUrl || !isAllowedAudioUrl(audio.audioUrl, { allowLocalAudio })) && !hasAudioFilePath) {
      throw new Error(`Day ${parsed.dayNumber}: thiếu audioUrl HTTPS hoặc đường dẫn public hợp lệ.`);
    }
    const audioDuration = audio.audioDuration === undefined ? undefined : Number(audio.audioDuration);
    if (audioDuration !== undefined && (!Number.isFinite(audioDuration) || audioDuration < 0)) {
      throw new Error(`Day ${parsed.dayNumber}: audioDuration phải là số không âm.`);
    }
    return {
      ...parsed,
      title: `Day ${parsed.dayNumber} – Questions ${parsed.questionStart}–${parsed.questionEnd}`,
      script,
      bilingualTranslation,
      vocabulary,
      ...(hasAudioFilePath ? { audioFilePath: audio.audioFilePath } : { audioUrl: audio.audioUrl }),
      ...(audioDuration === undefined ? {} : { audioDuration }),
      isPublished: false,
    };
  });
  return lessons.sort((left, right) => left.dayNumber - right.dayNumber);
};

export const validateCompleteToeicListeningDaySet = (lessons) => {
  const expectedDays = Array.from({ length: 23 }, (_, index) => index + 1);
  const actualDays = new Set(lessons.map(({ dayNumber }) => dayNumber));
  const missingDays = expectedDays.filter((dayNumber) => !actualDays.has(dayNumber));
  const unexpectedDays = [...actualDays].filter((dayNumber) => !expectedDays.includes(dayNumber));
  if (missingDays.length || unexpectedDays.length || actualDays.size !== expectedDays.length) {
    throw new Error(`Seed phải có chính xác Day 1–23. Thiếu: ${missingDays.join(', ') || 'không có'}; ngoài phạm vi: ${unexpectedDays.join(', ') || 'không có'}.`);
  }
  return lessons;
};
