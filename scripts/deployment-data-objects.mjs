import { z } from 'zod';

import manifest from '../seed.json' with { type: 'json' };
import { attachmentBase64, attachmentDigest, matchesUploadSignature } from '../src/core/shared/upload-content.mjs';

export const objectBytesLimit = 262_144;
export class MissingArchiveAttachment extends Error {}
const uploadBytesLimit = manifest.limits.upload.bytesPerFile;
const identifier = '[A-Za-z0-9_-]{1,200}', digest = '[a-f0-9]{64}';
const previewPattern = new RegExp(`^(?:previews|question-images)/(${identifier})/(${identifier})/(${digest})$`);
const uploadPattern = new RegExp(`^uploads/(${identifier})/(${identifier})/(${identifier})/([a-f0-9-]{36})/(${digest})$`);
const allMime = z.enum([...new Set(['image/png', 'image/jpeg', 'image/webp', ...manifest.limits.upload.mimeTypes])]);
export const archiveObject = z.object({
  bucket: z.literal('FORM_ASSETS'), key: z.string().refine(key => previewPattern.test(key) || uploadPattern.test(key)),
  mime: allMime,
  customMetadata: z.object({ workspaceId: z.string(), flowId: z.string(), mime: allMime }).strict(),
  data: z.string().max(Math.ceil(uploadBytesLimit / 3) * 4).regex(/^[A-Za-z0-9+/]*={0,2}$/),
}).strict();

export function objectBytes(object) {
  const parsed = archiveObject.parse(object);
  const upload = uploadPattern.exec(parsed.key), match = upload ?? previewPattern.exec(parsed.key);
  const binary = atob(parsed.data), bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  if (!match || !bytes.length || bytes.length > (upload ? uploadBytesLimit : objectBytesLimit) ||
    btoa(binary) !== parsed.data || match[1] !== parsed.customMetadata.workspaceId || match[2] !== parsed.customMetadata.flowId ||
    parsed.customMetadata.mime !== parsed.mime || (!upload && parsed.mime === 'application/pdf')) throw Error('Invalid archive attachment custody.');
  if (!matchesUploadSignature(parsed.mime, bytes)) throw Error('Invalid archive attachment type.');
  return bytes;
}

export async function checkObject(object) {
  const bytes = objectBytes(object);
  if (!object.key.endsWith('/' + await attachmentDigest(object.mime, bytes))) throw Error('Archive attachment checksum mismatch.');
  return bytes;
}

export function uploadKeyMatchesResponse(key, { id, responseId, workspaceId, flowId }) {
  const match = typeof key === 'string' && uploadPattern.exec(key);
  return !!match && match[1] === workspaceId && match[2] === flowId && match[3] === responseId && match[4] === id;
}

export function* objectReferences(table, rows) {
  if (table.name === 'response_attachments') {
    const columns = ['id', 'response_id', 'object_key', 'mime', 'size_bytes'].map(name => table.columns.indexOf(name));
    for (const row of rows) {
      const [id, responseId, key, mime, size] = columns.map(index => row[index]?.value);
      const match = typeof key === 'string' && uploadPattern.exec(key);
      if (!match || match[3] !== responseId || match[4] !== id) throw Error('Invalid response attachment reference.');
      yield { key, mime, size: Number(size), id, responseId };
    }
    return;
  }
  const names = ['form_settings_json', 'policy_snapshot_json', 'structure_json', 'question_settings_json', 'image_json'];
  if (table.name?.startsWith('ik_')) names.push('plan_json','record_json','value_json','attachment_json');
  const columns = names.map(name => ({name, index: table.columns.indexOf(name)})).filter(column => column.index >= 0);
  if (!columns.length) return;
  function* shareImages(value) {
    if (!value || typeof value !== 'object') return;
    const image = value.linkPreview?.image;
    if (image && typeof image.key === 'string' && image.key.startsWith('previews/')) yield image;
    for (const child of Object.values(value)) yield* shareImages(child);
  }
  const questionImage = image => typeof image?.key === 'string' && image.key.startsWith('question-images/');
  for (const row of rows) for (const {name, index} of columns) {
    if (row[index]?.type !== 'text') continue;
    const value = JSON.parse(row[index].value);
    if (name === 'question_settings_json' || name === 'image_json') {
      const image = name === 'image_json' ? value : value?.image;
      if (questionImage(image)) yield image;
      continue;
    }
    yield* shareImages(value);
    if (name !== 'structure_json') continue;
    // Templates embed their saved step and choice JSON as strings.
    for (const step of value?.steps ?? []) {
      const image = step.questionSettingsJson && JSON.parse(step.questionSettingsJson)?.image;
      if (questionImage(image)) yield image;
    }
    for (const choice of value?.choices ?? []) {
      const image = choice.imageJson && JSON.parse(choice.imageJson);
      if (questionImage(image)) yield image;
    }
  }
}
export function matchesObjectReference(reference, object) {
  if (!object || reference.mime !== object.mime) return false;
  if (reference.size === undefined) return true;
  const data = object.data;
  const size = data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
  return size === reference.size;
}

export function requireObjectReferences(tables, objects) {
  const uploads = new Set();
  const flows = tables.find(table => table.name === 'flows');
  const flowIdColumn = flows?.columns.indexOf('id') ?? -1;
  const flowOwnerColumn = flows?.columns.indexOf('workspace_id') ?? -1;
  const flowOwners = new Map((flows?.rows ?? []).map(row => [row[flowIdColumn]?.value, row[flowOwnerColumn]?.value]));
  const responses = tables.find(table => table.name === 'responses');
  const columns = ['id', 'workspace_id', 'flow_id'].map(name => responses?.columns.indexOf(name) ?? -1);
  const owners = new Map((responses?.rows ?? []).map(row => {
    const [id, workspaceId, flowId] = columns.map(index => row[index]?.value);
    return [id, { workspaceId, flowId }];
  }));
  for (const table of tables) for (const reference of objectReferences(table, table.rows)) {
    const object = objects.get(reference.key);
    if (!matchesObjectReference(reference, object)) throw Error('Backup is missing a referenced attachment. Preserve the deployment and export with FORM_ASSETS.');
    if (reference.size !== undefined) {
      const owner = owners.get(reference.responseId);
      if (!owner || flowOwners.get(owner.flowId) !== owner.workspaceId || !uploadKeyMatchesResponse(reference.key, { ...reference, ...owner })) throw Error('Invalid response attachment ownership.');
      uploads.add(reference.key);
    }
  }
  for (const key of objects.keys()) if (key.startsWith('uploads/') && !uploads.has(key)) throw Error('Backup contains an unreferenced response attachment.');
}

export function* uploadObjectKeys(tables) {
  const attachments = tables.find(table => table.name === 'response_attachments');
  if (attachments) for (const reference of objectReferences(attachments, attachments.rows)) yield reference.key;
}

export async function* bucketObjects(bucket, uploads = []) {
  if (!bucket) throw Error('FORM_ASSETS is required for attachment backup.');
  async function read(key, limit) {
    const object = await bucket.get(key);
    if (!object || object.size > limit) throw new MissingArchiveAttachment('A file is missing or exceeds the attachment limit.');
    const data = attachmentBase64(new Uint8Array(await object.arrayBuffer()));
    const record = archiveObject.parse({ bucket: 'FORM_ASSETS', key, mime: object.httpMetadata?.contentType, customMetadata: object.customMetadata, data });
    await checkObject(record);
    return record;
  }
  for (const prefix of ['previews/', 'question-images/']) {
    let cursor;
    do {
      const page = await bucket.list({ prefix, limit: 100, ...(cursor ? { cursor } : {}) });
      for (const entry of page.objects) yield await read(entry.key, objectBytesLimit);
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
  // Copy only uploads referenced in the same D1 snapshot, never staged writes or pending erasures.
  for (const key of uploads) yield await read(key, uploadBytesLimit);
}
