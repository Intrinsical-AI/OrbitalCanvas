import { expect, it } from 'vitest';
import { normalizeAvcDescription } from '../src/capture/avc.js';

// Each distinct record from the Firefox MP4s in the release audit, plus the
// High and Constrained Baseline records from its direct VideoEncoder probes.
const defective = [
  [
    'Firefox Main, five local exports',
    '014d401e0301001867674d401eeca0e857dd420000030002003d09001e2c5b2c0100056868ebecb2',
    '014d401effe10017674d401eeca0e857dd420000030002003d09001e2c5b2c01000468ebecb2',
  ],
  [
    'Firefox Main, public export',
    '014d401f0301001967674d401feca021822f72420000030002003d09001e30632c0100056868ebecb2',
    '014d401fffe10018674d401feca021822f72420000030002003d09001e30632c01000468ebecb2',
  ],
  [
    'Firefox High',
    '0164001e03010019676764001eacd941d0afba840000030004007a12003c58b6580100066868ebecb22c',
    '0164001effe100186764001eacd941d0afba840000030004007a12003c58b65801000568ebecb22c',
  ],
  [
    'Firefox Constrained Baseline',
    '0142c01e03010018676742c01ed901d0afba840000030004007a12003c58b9200100056868cb8cb2',
    '0142c01effe100176742c01ed901d0afba840000030004007a12003c58b92001000468cb8cb2',
  ],
];

it.each(defective)('repairs %s without modifying the input', (_name, original, expected) => {
  const backing = Buffer.from('abcd' + original + 'abcd', 'hex');
  const record = new DataView(backing.buffer, backing.byteOffset + 2, backing.length - 4);
  const fixed = normalizeAvcDescription(record);
  expect(Buffer.from(fixed).toString('hex')).toBe(expected);
  expect(backing.toString('hex')).toBe('abcd' + original + 'abcd');
  expect(normalizeAvcDescription(fixed)).toBe(fixed);
});

it.each([
  '014d4c15ffe10012674d4c158c681d0adba9b80868083c2211a801000468ce3c80',
  '014d4c1effe10012674d4c1e8c681d0afba9b80868083c2211a801000468ce3c80',
  '014d4c1fffe10013674d4c1f8c68043045ee49b80868083c2211a801000468ce3c80',
  '01640c15ffe1001367640c15ac18d03a15b7537010d0107844235001000468ce3c80fdf8f800',
])('preserves a valid Chromium record', (hex) => {
  const record = Uint8Array.from(Buffer.from(hex, 'hex')).buffer;
  expect(normalizeAvcDescription(record)).toBe(record);
});

it('preserves absent metadata and rejects incomplete or ambiguous repairs', () => {
  expect(normalizeAvcDescription(undefined)).toBeUndefined();
  const record = Buffer.from(defective[0][1], 'hex');
  for (let length = 0; length < record.length; length++)
    expect(() => normalizeAvcDescription(record.subarray(0, length))).toThrow('invalid H.264');

  const wrongProfile = Buffer.from(record);
  wrongProfile[10] = 0x64;
  const badNaluLengthSize = Buffer.from(record);
  badNaluLengthSize[4] = 2;
  const extraData = Buffer.concat([record, Buffer.of(0)]);
  const emptyPpsPayload = Buffer.from(record.subarray(0, -3));
  emptyPpsPayload.writeUInt16BE(2, emptyPpsPayload.length - 4);
  for (const bad of [wrongProfile, badNaluLengthSize, extraData, emptyPpsPayload])
    expect(() => normalizeAvcDescription(bad)).toThrow('invalid H.264');
});
