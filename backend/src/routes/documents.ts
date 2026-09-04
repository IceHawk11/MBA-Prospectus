import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';

import { env } from '../config/env.js';
import { aiJson, callAiService } from '../lib/aiClient.js';
import { AppError, asyncHandler } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import type { DocumentSummary, IngestResponse } from '../types/index.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.maxUploadBytes, files: 1 },
  fileFilter: (_req, file, done) => {
    const isPdf =
      file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      done(new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Only PDF files can be ingested.'));
      return;
    }
    done(null, true);
  },
});

const documentId = z.string().min(1).max(200);

export const documentsRouter: Router = Router();

documentsRouter.get(
  '/documents',
  asyncHandler(async (_req, res) => {
    res.json({ documents: await aiJson<DocumentSummary[]>({ path: '/documents' }) });
  }),
);

documentsRouter.post(
  '/documents',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const file = req.file;
    if (!file) throw AppError.badRequest('Attach a PDF in the "file" field.');

    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array(file.buffer)], { type: 'application/pdf' }),
      file.originalname,
    );

    const result = await aiJson<IngestResponse>({
      method: 'POST',
      path: '/documents',
      body: form,
    });

    logger.info('Ingested document', {
      title: result.document.title,
      pages: result.document.pages,
      chunks: result.document.chunks,
    });

    res.status(201).json(result);
  }),
);

documentsRouter.delete(
  '/documents/:id',
  asyncHandler(async (req, res) => {
    const id = documentId.parse(req.params.id);
    await callAiService({ method: 'DELETE', path: `/documents/${encodeURIComponent(id)}` });
    res.status(204).end();
  }),
);

documentsRouter.get(
  '/documents/:id/file',
  asyncHandler(async (req, res) => {
    const id = documentId.parse(req.params.id);
    const upstream = await callAiService({ path: `/documents/${encodeURIComponent(id)}/file` });

    res.setHeader('content-type', 'application/pdf');
    res.setHeader('content-disposition', `inline; filename="${id}.pdf"`);
    res.send(Buffer.from(await upstream.arrayBuffer()));
  }),
);
