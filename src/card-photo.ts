import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {HttpError} from './http.js';

const {PNG} = createRequire(import.meta.url)('pngjs') as {PNG: {sync: {
 read(bytes: Buffer): {width: number; height: number; data: Buffer};
 write(image: {width: number; height: number; data: Buffer}): Buffer;
}}};
export const maxPhotoBytes = 200 * 1024;
const maxDimension = 512;
const signature = Buffer.from('89504e470d0a1a0a', 'hex');

export function decodeCardPhoto(input: unknown) {
 if (!Buffer.isBuffer(input) || input.length < 33 || input.length > maxPhotoBytes ||
     !input.subarray(0, 8).equals(signature) || input.readUInt32BE(8) !== 13 ||
     input.toString('ascii', 12, 16) !== 'IHDR' || input[28] !== 0) {
  throw new HttpError(400, 'Expected a non-interlaced PNG of at most 200 KiB');
 }
 const width = input.readUInt32BE(16);
 const height = input.readUInt32BE(20);
 if (width < 1 || height < 1 || width > maxDimension || height > maxDimension) {
  throw new HttpError(400, 'Photo dimensions must be between 1 and 512 pixels');
 }
 try {
  // Check the chunk boundaries and reject a second header before the decoder
  // can use it to override the dimensions or interlace mode checked above.
  let offset = 33;
  let chunks = 1;
  while (offset < input.length) {
   if (++chunks > 256 || offset + 12 > input.length) throw new Error('Invalid chunks');
   const type = input.toString('ascii', offset + 4, offset + 8);
   offset += input.readUInt32BE(offset) + 12;
   if (offset > input.length || type === 'IHDR' || type === 'acTL') throw new Error('Invalid chunks');
  }
  // Store only the decoded pixels, dropping original metadata and ancillary chunks.
  const image = PNG.sync.read(input);
  const bytes = PNG.sync.write({width:image.width,height:image.height,data:image.data});
  return {bytes, sha256: photoDigest(bytes)};
 } catch {
  throw new HttpError(400, 'Invalid PNG photo');
 }
}

export const photoDigest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
