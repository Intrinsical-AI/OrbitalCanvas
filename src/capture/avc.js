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

function highProfileExtension(sps) {
  // Read only the fields between level_idc and the first bit-depth fields.
  let bitIndex = 32;
  const readBit = () => {
    const byte = sps[bitIndex >> 3];
    if (byte === undefined) throw invalidConfiguration();
    const shift = 7 - (bitIndex & 7);
    bitIndex++;
    return (byte >> shift) & 1;
  };
  const readUnsignedGolomb = (max) => {
    let zeros = 0;
    while (!readBit()) {
      zeros++;
      if (2 ** zeros > max + 1) throw invalidConfiguration();
    }
    let value = 1;
    for (let i = 0; i < zeros; i++) value = (value << 1) | readBit();
    if (value - 1 > max) throw invalidConfiguration();
    return value - 1;
  };

  readUnsignedGolomb(31); // seq_parameter_set_id
  const chromaFormat = readUnsignedGolomb(3);
  if (chromaFormat === 3) readBit(); // separate_colour_plane_flag
  const lumaDepth = readUnsignedGolomb(6);
  const chromaDepth = readUnsignedGolomb(6);
  return [0xfc | chromaFormat, 0xf8 | lumaDepth, 0xf8 | chromaDepth, 0];
}

/**
 * Repair the AVCDecoderConfigurationRecord emitted by affected native encoders.
 * https://bugzilla.mozilla.org/show_bug.cgi?id=2031056#c8
 * @param {AllowSharedBufferSource | undefined} description
 * @returns {AllowSharedBufferSource | undefined}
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

  // Firefox 162 removed the duplicate NAL headers from this single-pair record.
  if (bytes[4] !== 3 || bytes[5] !== 1 || ppsCount !== 1 || end !== bytes.length)
    throw invalidConfiguration();
  const duplicated = bytes[8] === 0x67 && bytes[9] === 0x67;
  const ppsStart = ppsOffset + 3;
  if (
    duplicated &&
    (end - ppsStart < 3 || bytes[ppsStart] !== 0x68 || bytes[ppsStart + 1] !== 0x68)
  )
    throw invalidConfiguration();

  const sps = bytes.subarray(8 + Number(duplicated), ppsOffset);
  const pps = bytes.subarray(ppsStart + Number(duplicated));
  if (sps.length < 5 || sps[1] !== bytes[1] || sps[2] !== bytes[2] || sps[3] !== bytes[3])
    throw invalidConfiguration();

  const extension = bytes[1] === 100 ? highProfileExtension(sps) : [];
  const extensionStart = 11 + sps.length + pps.length;
  const fixed = new Uint8Array(extensionStart + extension.length);
  fixed.set(bytes.subarray(0, 4));
  fixed.set([0xff, 0xe1, sps.length >> 8, sps.length & 0xff], 4);
  fixed.set(sps, 8);
  fixed.set([1, pps.length >> 8, pps.length & 0xff], 8 + sps.length);
  fixed.set(pps, 11 + sps.length);
  fixed.set(extension, extensionStart);
  return fixed.buffer;
}
