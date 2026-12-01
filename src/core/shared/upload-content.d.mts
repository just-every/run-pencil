export function matchesUploadSignature(mime: string, bytes: Uint8Array): boolean;
export function attachmentDigest(mime: string, bytes: Uint8Array): Promise<string>;
export function attachmentBase64(bytes: Uint8Array): string;
