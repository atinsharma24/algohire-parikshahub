import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PDFDocument} from 'pdf-lib';
import {decodeCardPhoto,maxPhotoBytes,photoDigest} from '../src/card-photo.js';
import {photoStorage,writePhotoObject} from '../src/storage.js';
import {bluePhoto,brownPhoto} from './fixtures/card-photos.js';

test('photo decoding yields stable, embeddable pixels and distinct content digests',async () => {
 const blue = decodeCardPhoto(bluePhoto);
 assert.equal(blue.sha256,photoDigest(blue.bytes));
 assert.deepEqual(decodeCardPhoto(blue.bytes),blue);
 assert.notEqual(blue.sha256,decodeCardPhoto(brownPhoto).sha256);
 const image = await (await PDFDocument.create()).embedPng(blue.bytes);
 assert.deepEqual(image.size(),{width:32,height:40});
});

test('photo validation rejects non-PNG, truncated, oversized and duplicate headers',() => {
 const oversized = Buffer.from(bluePhoto);
 oversized.writeUInt32BE(513,16);
 const interlaced = Buffer.from(bluePhoto);
 interlaced[28] = 1;
 const corrupt = Buffer.from(bluePhoto);
 corrupt[55] ^= 1;
 for (const bytes of [null,Buffer.alloc(maxPhotoBytes+1),Buffer.from('invalid'),bluePhoto.subarray(0,-5),
  oversized,interlaced,corrupt,Buffer.concat([bluePhoto.subarray(0,33),bluePhoto.subarray(8)])]) {
  assert.throws(() => decodeCardPhoto(bytes),{status:400});
 }
});

test('photo upload forwards cancellation and attempts the immutable key once',async t => {
 const {signal} = new AbortController();
 const timeout = Object.assign(new Error('injected transport timeout'),{name:'TimeoutError'});
 const handle: typeof photoStorage.config.requestHandler.handle = async (request,options) => {
  assert.equal(request.method,'PUT');
  assert.ok(options && 'abortSignal' in options);
  assert.equal(options.abortSignal,signal);
  throw timeout;
 };
 const attempt = t.mock.method(photoStorage.config.requestHandler,'handle',handle);
 await assert.rejects(writePhotoObject('photos/fixture/unique.png',bluePhoto,signal),{message:timeout.message});
 assert.equal(attempt.mock.callCount(),1);
});
