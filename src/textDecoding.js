/** Decode a text file as UTF-8, UTF-16 with a byte order mark, or GB18030. */
export function decodeText(buffer) {
  const bytes = new Uint8Array(buffer);
  const decode = (encoding) => new TextDecoder(encoding).decode(bytes).replace(/\r\n?/g, '\n');
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return decode('utf-16le');
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return decode('utf-16be');

  // Chinese text in GB18030 is almost entirely invalid UTF-8, while a damaged
  // UTF-8 file has a few bad bytes among many valid characters.
  const text = decode('utf-8');
  const invalid = (text.match(/\ufffd/g) || []).length;
  const valid = (text.match(/[^\x00-\x7f\ufffd]/g) || []).length;
  return invalid * 4 > valid ? decode('gb18030') : text;
}
