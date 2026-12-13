import { toCsv } from '@/lib/exportCsv';

jest.mock('@/lib/files', () => ({ shareText: jest.fn() }));
jest.mock('@/store/bike', () => ({ inventoryOf: () => ({ consumptions: [] }) }));

test('csv quotes commas, quotes and new lines, with a BOM for Excel', () => {
  expect(toCsv([['a', 'b,c'], ['say "hi"', 'x\ny']])).toBe('﻿a,"b,c"\r\n"say ""hi""","x\ny"\r\n');
});
