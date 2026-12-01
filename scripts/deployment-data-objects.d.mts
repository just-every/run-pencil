import { z } from 'zod';
type ArchiveMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf' | 'audio/webm' | 'video/webm';
export type ArchiveObject = { bucket: 'FORM_ASSETS'; key: string; mime: ArchiveMime; customMetadata: {workspaceId: string; flowId: string; mime: ArchiveMime}; data: string };
export class MissingArchiveAttachment extends Error {}
export const objectBytesLimit: number;
export const archiveObject: z.ZodType<ArchiveObject>;
export function objectBytes(object: ArchiveObject): Uint8Array;
export function checkObject(object: ArchiveObject): Promise<Uint8Array>;
export function objectReferences(table: {name?:string;columns:string[]}, rows: Iterable<Array<{type:string;value?:unknown}>>): Generator<{key:string;mime:string;size?:number}>;
export function requireObjectReferences(tables: Array<{name?:string;columns:string[];rows:Array<Array<{type:string;value?:unknown}>>}>, objects: Map<string, ArchiveObject>): void;
export function bucketObjects(bucket: R2Bucket, uploads?: Iterable<string>): AsyncGenerator<ArchiveObject>;
export function uploadObjectKeys(tables: Array<{name?:string;columns:string[];rows:Iterable<Array<{type:string;value?:unknown}>>}>): Generator<string>;
