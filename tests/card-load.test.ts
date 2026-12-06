import assert from 'node:assert/strict';
import test from 'node:test';
import {PDFDocument, StandardFonts} from 'pdf-lib';
import {fingerprint, pdfFailure, statusFailure, verifyPdfIdentity} from '../scripts/card-load.js';

test('PDF validation rejects another same-length body, bad MIME, and bad magic', () => {
  const headers = new Headers({'content-type': 'application/pdf'});
  const expected = fingerprint(Buffer.from('%PDF-synthetic-one'));
  assert.equal(pdfFailure(headers, Buffer.from('%PDF-synthetic-one'), expected), undefined);
  assert.equal(pdfFailure(headers, Buffer.from('%PDF-synthetic-two'), expected), 'wrong-pdf-body');
  assert.equal(pdfFailure(new Headers(), Buffer.from('%PDF-synthetic-one'), expected), 'non-pdf-mime');
  assert.equal(pdfFailure(headers, Buffer.from('not a PDF'), expected), 'non-pdf-magic');
});

test('preflight PDF identity checks both complete rendered lines', async () => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage().drawText('Candidate: demo-12\nCard: card-12', {font});
  const bytes = Buffer.from(await pdf.save());
  await verifyPdfIdentity(bytes, 'demo-12', 'card-12');
  await assert.rejects(verifyPdfIdentity(bytes, 'demo-1', 'card-12'), /Wrong candidate or card ID/);
  await assert.rejects(verifyPdfIdentity(bytes, 'demo-12', 'card-1'), /Wrong candidate or card ID/);
});

test('status validation requires ready state and the exact ID and version', () => {
  const card = {id: 'card-1', version: 2};
  const check = (body: unknown) => statusFailure(Buffer.from(JSON.stringify(body)), card);
  assert.equal(check({...card, state: 'ready'}), undefined);
  assert.equal(check({...card, id: 'card-2', state: 'ready'}), 'wrong-status-body');
  assert.equal(check({...card, version: 1, state: 'ready'}), 'wrong-status-body');
  assert.equal(check({...card, state: 'replacement-queued'}), 'wrong-status-body');
  assert.equal(statusFailure(Buffer.from('{'), card), 'invalid-status-json');
});
