const UNASSIGNED_GROUP_LABEL = 'Chưa phân nhóm';
const UNASSIGNED_ALIASES = new Set(['', '-', 'na', 'n/a', 'none', 'null', 'khong co', 'chua phan nhom']);

const collapseWhitespace = (value) => String(value || '')
  .replace(/[\u0009-\u000d\u0020\u00a0\u2000-\u200a\u202f\u205f\u3000]+/gu, ' ')
  .trim()
  .replace(/ +/g, ' ');

const foldGroupText = (value) => collapseWhitespace(value)
  .normalize('NFKD')
  .replace(/\p{M}/gu, '')
  .replace(/đ/gi, 'd')
  .toLocaleLowerCase('vi');

const GROUP_MARKER_BOUNDARY = '[^\\p{L}\\p{N}]';
const GROUP_FROM_NAME_PATTERN = new RegExp(
  `(?:^|${GROUP_MARKER_BOUNDARY})(?:nhom|lop)(?:\\s+(?:toeic|toiec|nhom|lop))*\\s*(\\d{1,6})(?:\\s+(?:toeic|toiec))?$`,
  'u',
);
const REVERSED_GROUP_FROM_NAME_PATTERN = new RegExp(
  `(?:^|${GROUP_MARKER_BOUNDARY})toeic\\s+(?:nhom|lop)(?:\\s+(?:toeic|toiec|nhom|lop))*\\s*(\\d{1,6})(?:\\s+(?:toeic|toiec))?$`,
  'u',
);
const TOEIC_GROUP_FROM_NAME_PATTERN = new RegExp(
  `(?:^|${GROUP_MARKER_BOUNDARY})(?:toeic|toiec)\\s*(\\d{1,6})(?:\\s+(?:toeic|toiec))?$`,
  'u',
);
const COURSE_GROUP_FROM_NAME_PATTERN = new RegExp(
  `(?:^|${GROUP_MARKER_BOUNDARY})(?:khoa|k)\\s*(\\d{1,6})$`,
  'u',
);
const BARE_MIGRATABLE_GROUP_FROM_NAME_PATTERN = new RegExp(
  `(?:^|${GROUP_MARKER_BOUNDARY})(47|48)$`,
  'u',
);

const safeRawGroupName = (value) => (typeof value === 'string' ? collapseWhitespace(value) : '');

const getNumericAlias = (folded) => {
  const match = folded.match(/^(\d{1,6})$|^(?:nhom|lop) (\d{1,6})$|^toeic (\d{1,6})$|^(?:nhom|lop) toeic (\d{1,6})$|^(?:nhom|lop) (\d{1,6}) toeic$|^nhom lop (\d{1,6})$/u);
  return match?.slice(1).find(Boolean) || null;
};

/**
 * Classifies a raw group name without mutating the stored value.
 * Numeric aliases are deliberately strict; descriptive or ambiguous names
 * receive their own stable key and are never merged with a numeric group.
 */
export const getStudentGroupIdentity = (value) => {
  const rawGroupName = safeRawGroupName(value);
  const folded = foldGroupText(rawGroupName);
  if (!folded || UNASSIGNED_ALIASES.has(folded)) {
    return {
      rawGroupName: rawGroupName || null,
      groupKey: 'unassigned',
      canonicalName: UNASSIGNED_GROUP_LABEL,
      normalizationStatus: 'UNASSIGNED',
      normalizedText: folded,
    };
  }

  const numericGroupNumber = getNumericAlias(folded);
  if (numericGroupNumber) {
    return {
      rawGroupName,
      groupKey: `group:${numericGroupNumber}`,
      canonicalName: `Nhóm ${numericGroupNumber}`,
      normalizationStatus: 'CANONICAL',
      normalizedText: folded,
    };
  }

  const looksLikeIncompleteOrAmbiguousNumericGroup = /(?:^| )(?:nhom|lop|toeic)(?: |$)/u.test(folded)
    || /\d/u.test(folded);
  const isKnownDescriptiveGroup = folded === 'test kiem soat hoc vien'
    || /^lop toeic \d{1,6} co ban$/u.test(folded)
    || /^lop toeic \d{1,6}\+ k\d+$/u.test(folded);

  return {
    rawGroupName,
    groupKey: `${isKnownDescriptiveGroup ? 'custom' : 'review'}:${folded}`,
    canonicalName: rawGroupName,
    normalizationStatus: isKnownDescriptiveGroup ? 'CUSTOM' : (looksLikeIncompleteOrAmbiguousNumericGroup ? 'NEEDS_REVIEW' : 'CUSTOM'),
    normalizedText: folded,
  };
};

/**
 * Finds an explicit numeric group marker in a student's name.
 * Only markers at the end of the name are accepted to avoid treating
 * descriptive names such as "Lớp TOEIC 500 Cơ bản" as group 500.
 */
export const extractStudentGroupNumberFromName = (value) => {
  const folded = foldGroupText(value)
    .replace(/[–—]/gu, '-')
    .replace(/_/gu, ' ');
  const match = folded.match(GROUP_FROM_NAME_PATTERN)
    || folded.match(REVERSED_GROUP_FROM_NAME_PATTERN)
    || folded.match(TOEIC_GROUP_FROM_NAME_PATTERN)
    || folded.match(COURSE_GROUP_FROM_NAME_PATTERN)
    || folded.match(BARE_MIGRATABLE_GROUP_FROM_NAME_PATTERN);
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isSafeInteger(number) && number >= 1 ? number : null;
};

export const normalizeStudentGroupName = (value) =>
  typeof value === 'string' ? collapseWhitespace(value) : null;

export const normalizeStudentGroupForStorage = (value) => {
  const cleaned = normalizeStudentGroupName(value);
  const identity = getStudentGroupIdentity(cleaned);
  return identity.normalizationStatus === 'UNASSIGNED' ? '' : identity.canonicalName;
};

export const isValidStudentGroupName = (value) =>
  typeof value === 'string' && value.length <= 100 && !/[\u0000-\u001f\u007f]/.test(value);

export const compareStudentGroupIdentities = (left, right) => {
  if (left.groupKey === 'unassigned') return right.groupKey === 'unassigned' ? 0 : 1;
  if (right.groupKey === 'unassigned') return -1;

  const leftNumber = left.groupKey.match(/^group:(\d+)$/u)?.[1];
  const rightNumber = right.groupKey.match(/^group:(\d+)$/u)?.[1];
  if (leftNumber && rightNumber) return Number(leftNumber) - Number(rightNumber);
  if (leftNumber) return -1;
  if (rightNumber) return 1;
  return left.canonicalName.localeCompare(right.canonicalName, 'vi', { numeric: true, sensitivity: 'base' });
};

export { UNASSIGNED_GROUP_LABEL };
