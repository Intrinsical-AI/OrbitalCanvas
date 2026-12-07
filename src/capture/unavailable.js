export function captureUnavailable(format, reason) {
  const message =
    format === 'share'
      ? 'H.264/MP4 encoding is unavailable in this browser. Try another browser or choose Automatic and convert the file to H.264 MP4 before sharing (see the README).'
      : 'No working worker video encoder supports this capture. PNG remains available.';
  return new Error(message + (reason ? ' ' + reason : ''));
}
