// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  formatDate, getContentTimestamp, getPublishedTimestamp,
// eslint-disable-next-line import/no-relative-packages
} from '../scripts/shared.js';

describe('indexed dates', () => {
  it('normalizes numeric seconds, milliseconds, and ISO dates to the same timestamp', () => {
    const iso = '2025-01-01T00:00:00Z';
    const ms = Date.parse(iso);
    [ms / 1000, String(ms / 1000), ms, String(ms), iso].forEach((date) => {
      expect(getPublishedTimestamp({ date })).toBe(ms);
      expect(getContentTimestamp({ lastModified: date })).toBe(ms);
      expect(formatDate(date)).toBe(formatDate(iso));
    });
  });

  it('falls back past invalid populated dates while preserving each helper priority', () => {
    const entry = {
      date: 'bad', publisheddate: '2024-01-01', lastModified: '2025-01-01',
    };
    expect(getPublishedTimestamp(entry)).toBe(Date.parse('2024-01-01'));
    expect(getContentTimestamp(entry)).toBe(Date.parse('2025-01-01'));
    expect(getContentTimestamp({ ...entry, lastModified: 'bad' })).toBe(Date.parse('2024-01-01'));
  });

  it('rejects invalid and out-of-range dates and returns zero if no field is valid', () => {
    ['bad', '', '999999999999999999999999'].forEach((date) => {
      expect(formatDate(date)).toBe('');
      expect(getPublishedTimestamp({ date })).toBe(0);
    });
  });
});
