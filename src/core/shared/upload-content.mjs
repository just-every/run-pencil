import { webmRecordingSeconds } from './webm-recording.mjs';

const startsWith = (bytes, signature, offset = 0) => signature.every((byte, index) => bytes[offset + index] === byte);

export function matchesUploadSignature(mime, bytes) {
  switch (mime) {
    case 'application/pdf': return startsWith(bytes, [37, 80, 68, 70, 45]) && bytes.length >= 8;
    case 'image/jpeg': return startsWith(bytes, [255, 216, 255]);
    case 'image/png': return startsWith(bytes, [137, 80, 78, 71, 13, 10, 26, 10]);
    case 'image/webp': return startsWith(bytes, [82, 73, 70, 70]) && startsWith(bytes, [87, 69, 66, 80], 8);
    case 'audio/webm':
    case 'video/webm': return webmRecordingSeconds(mime, bytes) !== null;
    default: return false;
  }
}

export async function attachmentDigest(mime, bytes) {
  const prefix = new TextEncoder().encode(mime + '\0');
  const content = new Uint8Array(prefix.length + bytes.length);
  content.set(prefix);
  content.set(bytes, prefix.length);
  const hash = await crypto.subtle.digest('SHA-256', content);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function attachmentBase64(bytes) {
  const chunks = [];
  // This chunk size is divisible by three, so only the final chunk pads.
  for (let start = 0; start < bytes.length; start += 32766) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(start, start + 32766))));
  }
  return chunks.join('');
}
