const malformed = () => { throw new Error('Invalid WebM recording'); };

function vint(bytes, offset, end, identifier = false) {
  const first = bytes[offset];
  if (!first || offset >= end) return malformed();
  let width = 1, marker = 128;
  while (!(first & marker)) { marker >>= 1; width++; }
  if (offset + width > end || (identifier && width > 4)) return malformed();
  let value = identifier ? first : first & (marker - 1);
  let unknown = !identifier && value === marker - 1;
  for (let i = 1; i < width; i++) {
    const byte = bytes[offset + i];
    value = value * 256 + byte;
    unknown &&= byte === 255;
  }
  if (!unknown && !Number.isSafeInteger(value)) return malformed();
  return { value: unknown ? null : value, next: offset + width };
}

function element(bytes, offset, end) {
  const id = vint(bytes, offset, end, true);
  const size = vint(bytes, id.next, end);
  const stop = size.value === null ? end : size.next + size.value;
  if (stop > end) return malformed();
  return { id: id.value, start: size.next, end: stop, unknown: size.value === null };
}

function* children(bytes, start, end) {
  while (start < end) {
    const child = element(bytes, start, end);
    if (child.unknown) return malformed();
    yield child;
    start = child.end;
  }
}

function unsigned(bytes, field) {
  if (field.start === field.end || field.end - field.start > 6) return malformed();
  let value = 0;
  for (let i = field.start; i < field.end; i++) value = value * 256 + bytes[i];
  return value;
}

const decoder = new TextDecoder();
const text = (bytes, field) => decoder.decode(bytes.subarray(field.start, field.end));
const segmentIds = new Set([0x114d9b74, 0x1549a966, 0x1654ae6b, 0x1f43b675, 0x1c53bb6b, 0x1941a469, 0x1043a770, 0x1254c367]);
const videoCodecs = new Set(['V_VP8', 'V_VP9', 'V_AV1']);
const audioCodecs = new Set(['A_OPUS', 'A_VORBIS']);

function trackList(bytes, field) {
  const tracks = new Map();
  for (const entry of children(bytes, field.start, field.end)) {
    if (entry.id !== 0xae) continue;
    let number, type, codec;
    for (const child of children(bytes, entry.start, entry.end)) {
      if (child.id === 0xd7) number = unsigned(bytes, child);
      if (child.id === 0x83) type = unsigned(bytes, child);
      if (child.id === 0x86) codec = text(bytes, child);
    }
    if (!number || [...tracks.values()].includes(type) || tracks.has(number) ||
      !(type === 1 ? videoCodecs.has(codec) : type === 2 && audioCodecs.has(codec))) return malformed();
    tracks.set(number, type);
  }
  return tracks;
}

function readBlock(bytes, field, tracks, seen) {
  const number = vint(bytes, field.start, field.end);
  if (!tracks.has(number.value) || number.next + 3 >= field.end ||
    (bytes[number.next + 2] & 0x06) !== 0) return malformed();
  seen.add(tracks.get(number.value));
  const raw = bytes[number.next] * 256 + bytes[number.next + 1];
  return raw >= 32768 ? raw - 65536 : raw;
}

function clusterEnd(bytes, cluster, tracks, seen) {
  let time, relative = -Infinity;
  let pointer = cluster.start;
  while (pointer < cluster.end) {
    const child = element(bytes, pointer, cluster.end);
    if (cluster.unknown && segmentIds.has(child.id)) break;
    if (child.unknown) return malformed();
    pointer = child.end;
    if (child.id === 0xe7) time = unsigned(bytes, child);
    if (child.id === 0xa3) relative = Math.max(relative, readBlock(bytes, child, tracks, seen));
    if (child.id === 0xa0) {
      let block, duration = 0;
      for (const part of children(bytes, child.start, child.end)) {
        if (part.id === 0xa1) block = readBlock(bytes, part, tracks, seen);
        if (part.id === 0x9b) duration = unsigned(bytes, part);
      }
      if (block === undefined) return malformed();
      relative = Math.max(relative, block + duration);
    }
  }
  if (time === undefined || !Number.isFinite(relative)) return malformed();
  return { next: pointer, timestamp: time + relative };
}

/** Reads the declared duration and every WebM cluster time. Live MediaRecorder clips may omit Duration. */
export function webmRecordingSeconds(mime, bytes) {
  try {
    const header = element(bytes, 0, bytes.length);
    if (header.id !== 0x1a45dfa3 || header.unknown ||
      !Array.from(children(bytes, header.start, header.end)).some(field => field.id === 0x4282 && text(bytes, field) === 'webm')) return null;
    const segment = element(bytes, header.end, bytes.length);
    if (segment.id !== 0x18538067 || segment.end !== bytes.length) return null;
    let scale = 1_000_000, duration = 0, latest = -Infinity, tracks;
    const seen = new Set();
    let pointer = segment.start;
    while (pointer < segment.end) {
      const field = element(bytes, pointer, segment.end);
      pointer = field.end;
      if (field.id === 0x1f43b675) {
        if (!tracks) return null;
        const cluster = clusterEnd(bytes, field, tracks, seen);
        pointer = cluster.next;
        latest = Math.max(latest, cluster.timestamp);
        continue;
      }
      if (field.unknown || field.id === segment.id) return null;
      if (field.id === 0x1654ae6b) {
        if (tracks) return null;
        tracks = trackList(bytes, field);
      }
      if (field.id === 0x1549a966) {
        for (const part of children(bytes, field.start, field.end)) {
          if (part.id === 0x2ad7b1) scale = unsigned(bytes, part);
          if (part.id === 0x4489) {
            const data = new DataView(bytes.buffer, bytes.byteOffset + part.start, part.end - part.start);
            const value = data.byteLength === 4 ? data.getFloat32(0) : data.byteLength === 8 ? data.getFloat64(0) : NaN;
            duration = Math.max(duration, value);
          }
        }
      }
    }
    if (!tracks?.size || !seen.has(2) || (mime === 'video/webm' ? !seen.has(1) : tracks.size !== 1)) return null;
    const seconds = Math.max(latest, duration) * scale / 1e9;
    return Number.isFinite(latest) && Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  } catch {
    return null;
  }
}
