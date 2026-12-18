// Binary attachment downloads (résumé, photo) and proof screenshot uploads for AI Apply.
import {
  AI_APPLY_API_PREFIX,
  AI_APPLY_MAX_PHOTO_BYTES,
  AI_APPLY_MAX_RESUME_BYTES,
  AI_APPLY_SCOPE_MESSAGE,
  AI_APPLY_UPDATE_MESSAGE,
  AiApplyHttpError,
  AiApplyStop,
  aiApplyBase64,
  aiApplyFilename,
  aiApplyIsRecord,
  aiApplyText,
} from './ai-apply-utils.js';

export function createAiApplyAttachments({
  timing,
  getSettings,
  runnerId,
  clientHeaders,
  pauseForScope,
  pauseForUpdate,
  captureTab,
}) {
  // Best effort: a missing screenshot never holds up or fails a run.
  async function captureProof(ctx, kind) {
    if (!captureTab || !['review', 'confirmation'].includes(kind)) return false;
    const image = await Promise.resolve(captureTab(ctx)).catch(() => null);
    return image ? uploadProof(ctx, kind, image) : false;
  }

  async function uploadProof(ctx, kind, image) {
    try {
      const settings = await getSettings();
      if (!settings?.connectionToken) return false;
      const form = new FormData();
      form.append('kind', kind);
      form.append('image', image, `${kind}.${image.type === 'image/png' ? 'png' : 'jpg'}`);
      const response = await fetch(
        `${settings.apiBase}${AI_APPLY_API_PREFIX}/ai-apply/runs/${encodeURIComponent(ctx.runId)}/proof`,
        {
          method: 'POST',
          credentials: 'omit',
          headers: {
            Accept: 'application/json',
            ...clientHeaders,
            Authorization: `Bearer ${settings.connectionToken}`,
            'X-AI-Apply-Runner-Id': ctx.runnerId || (await runnerId()),
          },
          body: form,
          signal: AbortSignal.timeout(timing.requestTimeoutMs),
        },
      );
      return response.ok;
    } catch {
      return false;
    }
  }

  async function downloadBinaryAttachment(
    ctx,
    { path, accept, maxBytes, tooLargeMessage, errorPrefix },
  ) {
    const settings = await getSettings();
    let response;
    try {
      response = await fetch(`${settings.apiBase}${AI_APPLY_API_PREFIX}${path}`, {
        method: 'GET',
        credentials: 'omit',
        headers: {
          Accept: accept,
          ...clientHeaders,
          Authorization: `Bearer ${settings.connectionToken}`,
          'X-AI-Apply-Runner-Id': ctx.runnerId || (await runnerId()),
        },
        signal: AbortSignal.timeout(timing.resumeTimeoutMs),
      });
    } catch {
      throw new AiApplyHttpError(`${errorPrefix} download failed.`, 0);
    }
    if (response.status === 409) {
      ctx.canceled = true;
      throw new AiApplyStop('canceled');
    }
    if (!response.ok) {
      const code =
        response.status === 403
          ? aiApplyText((await response.json?.().catch(() => null))?.code, 40)
          : '';
      if (code === 'insufficient_scope') {
        await pauseForScope();
        throw new AiApplyHttpError(AI_APPLY_SCOPE_MESSAGE, 403, code);
      }
      if (response.status === 426) {
        await pauseForUpdate((await response.json?.().catch(() => null))?.minExtensionVersion);
        throw new AiApplyHttpError(AI_APPLY_UPDATE_MESSAGE, 426, 'upgrade_required');
      }
      throw new AiApplyHttpError(
        `${errorPrefix} download failed (HTTP ${response.status}).`,
        response.status,
      );
    }
    const contentLengthHeader = response.headers?.get?.('content-length');
    if (contentLengthHeader != null && contentLengthHeader !== '') {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > maxBytes) {
        await response.body?.cancel?.().catch(() => {});
        throw new AiApplyHttpError(tooLargeMessage, 413);
      }
    }
    let bytes;
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || !value.byteLength) continue;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new AiApplyHttpError(tooLargeMessage, 413);
          }
          chunks.push(value);
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // Already released.
        }
      }
      bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
    } else {
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    if (!bytes.byteLength || bytes.byteLength > maxBytes) {
      throw new AiApplyHttpError(tooLargeMessage, 413);
    }
    return { response, bytes };
  }

  async function photoFile(ctx) {
    if (ctx.photoFile) return ctx.photoFile;
    const { response, bytes } = await downloadBinaryAttachment(ctx, {
      path: `/ai-apply/runs/${encodeURIComponent(ctx.runId)}/photo`,
      accept: 'image/*',
      maxBytes: AI_APPLY_MAX_PHOTO_BYTES,
      tooLargeMessage: 'The photo is empty or too large.',
      errorPrefix: 'Photo',
    });
    const type =
      aiApplyText(String(response.headers.get('content-type') || '').split(';')[0], 100) ||
      'image/jpeg';
    ctx.photoFile = {
      role: 'photo',
      name: aiApplyFilename(response.headers.get('content-disposition'), 'Photo.jpg'),
      type,
      base64: aiApplyBase64(bytes),
    };
    return ctx.photoFile;
  }

  async function resumeFile(ctx) {
    if (ctx.resumeFile) return ctx.resumeFile;
    const meta = aiApplyIsRecord(ctx.packet.resume) ? ctx.packet.resume : {};
    const expectedPath = `/ai-apply/runs/${encodeURIComponent(ctx.runId)}/resume`;
    const path = meta.path === expectedPath ? meta.path : expectedPath;
    const { response, bytes } = await downloadBinaryAttachment(ctx, {
      path,
      accept: '*/*',
      maxBytes: AI_APPLY_MAX_RESUME_BYTES,
      tooLargeMessage: 'The résumé file is empty or too large.',
      errorPrefix: 'Résumé',
    });
    ctx.resumeFile = {
      role: 'resume',
      name: aiApplyFilename(
        response.headers.get('content-disposition'),
        meta.filename || 'Resume.pdf',
      ),
      type:
        aiApplyText(String(response.headers.get('content-type') || '').split(';')[0], 100) ||
        aiApplyText(meta.contentType, 100) ||
        'application/pdf',
      base64: aiApplyBase64(bytes),
    };
    return ctx.resumeFile;
  }

  return { captureProof, photoFile, resumeFile };
}
