import { compareArabicNames } from './gradeRules.ts';

export interface ClassSectionGroupedBucket<T> {
  key: string;
  className: string;
  sectionName: string;
  items: T[];
}

const SCIENTIFIC_CLASS_RANK: Array<[string, number]> = [
  ['الرابع', 1],
  ['الخامس', 2],
  ['السادس', 3],
];

function getClassSortRank(className: string): number {
  const clean = (className || '').trim();
  for (const [needle, rank] of SCIENTIFIC_CLASS_RANK) {
    if (clean.includes(needle)) return rank;
  }
  return 99;
}

/**
 * Automatically partitions students or scanned control entries by Class then Section,
 * ordering classes (4th -> 5th -> 6th Scientific), sections أ -> ي, and student names أ -> ي.
 */
export function groupControlEntriesByClassAndSection<
  T extends { className: string; sectionName: string; fullName: string }
>(items: T[]): ClassSectionGroupedBucket<T>[] {
  const bucketMap = new Map<string, ClassSectionGroupedBucket<T>>();

  for (const item of items) {
    const className = (item.className || 'غير محدد').trim() || 'غير محدد';
    const sectionName = (item.sectionName || 'عام').trim() || 'عام';
    const key = `${className}::${sectionName}`;
    let bucket = bucketMap.get(key);
    if (!bucket) {
      bucket = { key, className, sectionName, items: [] };
      bucketMap.set(key, bucket);
    }
    bucket.items.push(item);
  }

  const buckets = Array.from(bucketMap.values());
  for (const b of buckets) {
    b.items.sort((a, bItem) => compareArabicNames(a.fullName, bItem.fullName));
  }

  buckets.sort((a, b) => {
    const rankDiff = getClassSortRank(a.className) - getClassSortRank(b.className);
    if (rankDiff !== 0) return rankDiff;
    const clsDiff = compareArabicNames(a.className, b.className);
    if (clsDiff !== 0) return clsDiff;
    return compareArabicNames(a.sectionName, b.sectionName);
  });

  return buckets;
}

/**
 * Parses Content-Disposition headers with RFC 5987 UTF-8 filename* priority,
 * preserving Arabic filenames cleanly across browsers and Android WebView.
 */
export function resolveFilenameFromContentDisposition(
  disposition: string | null | undefined,
  fallbackFilename: string
): string {
  const cleanFallback = String(fallbackFilename || 'export.bin').trim() || 'export.bin';
  if (!disposition) return cleanFallback;

  const utf8Match = /filename\*=(?:UTF-8|utf-8)''([^;\r\n"]+)/i.exec(disposition);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
      if (decoded && !/^[_.\-]+$/.test(decoded)) {
        return decoded;
      }
    } catch {
      // fall through
    }
  }

  const plainMatch = /filename\s*=\s*"?([^";\r\n]+)"?/i.exec(disposition);
  if (plainMatch?.[1]) {
    const plain = plainMatch[1].trim();
    // Ignore underscore-only fallback masks created by ASCII sanitization when Arabic fallback is available
    const baseWithoutExt = plain.replace(/\.[^.]+$/, '');
    if (plain && !/^[_.\-\s]+$/.test(baseWithoutExt)) {
      return plain;
    }
  }

  return cleanFallback;
}
