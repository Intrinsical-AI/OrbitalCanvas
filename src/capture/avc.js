function invalidConfiguration() {
  return new Error('The encoder produced an invalid H.264 configuration record.');
}

function skipParameterSets(bytes, offset, count, type) {
  const minimumLength = type === 7 ? 5 : 2;
  for (let i = 0; i < count; i++) {
    if (offset + 2 > bytes.length) throw invalidConfiguration();
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    const start = offset + 2;
    offset = start + length;
    if (length < minimumLength || offset > bytes.length || (bytes[start] & 0x9f) !== type)
      throw invalidConfiguration();
  }
  return offset;
}

/**
 * Repair the AVCDecoderConfigurationRecord emitted by affected native encoders.
 * https://bugzilla.mozilla.org/show_bug.cgi?id=2049470
 * @param {BufferSource | undefined} description
 * @returns {BufferSource | undefined}
 */
export function normalizeAvcDescription(description) {
  // Without a description, Mediabunny can extract the parameter sets from Annex B.
  if (description === undefined) return description;
  const bytes = ArrayBuffer.isView(description)
    ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
    : new Uint8Array(description);
  if (bytes.length < 7 || bytes[0] !== 1 || (bytes[4] & 3) === 2) throw invalidConfiguration();

  const ppsOffset = skipParameterSets(bytes, 6, bytes[5] & 31, 7);
  const ppsCount = bytes[ppsOffset];
  if (ppsCount === undefined) throw invalidConfiguration();
  const end = skipParameterSets(bytes, ppsOffset + 1, ppsCount, 8);
  if ((bytes[4] & 0xfc) === 0xfc && (bytes[5] & 0xe0) === 0xe0) return description;

  // Limit repair to the observed single SPS/PPS record with the duplicated NAL headers.
  // The actual profile, constraint flags and level still follow the second SPS header.
  if (
    bytes[4] !== 3 ||
    bytes[5] !== 1 ||
    ppsCount !== 1 ||
    ppsOffset < 14 ||
    end < ppsOffset + 6 ||
    end !== bytes.length ||
    bytes[8] !== 0x67 ||
    bytes[9] !== 0x67 ||
    bytes[10] !== bytes[1] ||
    bytes[11] !== bytes[2] ||
    bytes[12] !== bytes[3] ||
    bytes[ppsOffset + 3] !== 0x68 ||
    bytes[ppsOffset + 4] !== 0x68
  )
    throw invalidConfiguration();

  const sps = bytes.subarray(9, ppsOffset);
  const pps = bytes.subarray(ppsOffset + 4);
  const fixed = new Uint8Array(bytes.length - 2);
  fixed.set(bytes.subarray(0, 4));
  fixed.set([0xff, 0xe1, sps.length >> 8, sps.length & 0xff], 4);
  fixed.set(sps, 8);
  fixed.set([1, pps.length >> 8, pps.length & 0xff], 8 + sps.length);
  fixed.set(pps, 11 + sps.length);
  return fixed.buffer;
}
