import { imageTarget, fetchPicture } from './images.js';
import sanitize from 'sanitize-html';
import { convert } from 'html-to-text';
import iconv from 'iconv-lite';
import { z } from 'zod';
import { sensitive, redacting, redactionNotice, maskText } from './privacy.js';
import { simpleParser } from 'mailparser';

export const MiB = 1024 * 1024;
export const maxMessage = 64 * MiB;
const htmlLimit = 3 * MiB;
export const parseOptions = {
  skipImageLinks: true,
  skipTextToHtml: true,
  skipHtmlToText: true,
};
const imageTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const cidPattern = /^[A-Za-z0-9._@+-]{1,100}$/;
// Base64 lines carry 57 bytes per 78 wire bytes including CRLF.
export const maxWireBytes = 25_000_000;
export class MessageTooLarge extends Error {}
const maxFiles = 10;
export const maxOutgoing = Math.ceil(maxWireBytes / 78) * 57;
const maxEncoded = 4 * Math.ceil(maxOutgoing / 3);
const withheld = Object.freeze({
  status: 'filtered',
  notice: 'Withheld by privacy settings. Do not retry.',
});
const file = z.strictObject({
  filename: z.string().min(1).max(160),
  contentType: z.string().min(3).max(120),
  base64: z
    .string()
    .min(4)
    .max(maxEncoded)
    .describe('Standard base64 file bytes only, never a path or URL.'),
  cid: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe('Inline image ID referenced by <img src="cid:ID"> in html.'),
});
export const richFields = {
  html: z
    .string()
    .min(1)
    .max(100000)
    .optional()
    .describe('Sanitized HTML with HTTPS links and optional cid: images.'),
  attachments: z
    .array(file)
    .max(maxFiles)
    .optional()
    .describe(
      'Up to 25 MB including encoding and body. Hosting request limits also apply. Only attach files requested by the owner.',
    ),
};
function check(value) {
  if (!value) throw Error('Invalid MIME content.');
}
function decode(value) {
  const bytes = Buffer.from(value, 'base64');
  check(bytes.length && bytes.toString('base64') === value);
  return bytes;
}
function imageType(b) {
  if (b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
    return 'image/png';
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) return 'image/jpeg';
  if (/^GIF8[79]a/.test(b.toString('latin1', 0, 6))) return 'image/gif';
  if (
    b.toString('latin1', 0, 4) === 'RIFF' &&
    b.toString('latin1', 8, 12) === 'WEBP'
  )
    return 'image/webp';
}
function visible(html) {
  return convert(html, {
    wordwrap: false,
    limits: { maxInputLength: htmlLimit, maxDepth: 512 },
    selectors: [
      { selector: 'a', options: { ignoreHref: true } },
      { selector: 'img', format: 'alt' },
      { selector: 'h1', options: { uppercase: false } },
      { selector: 'h2', options: { uppercase: false } },
    ],
    formatters: {
      alt: (elem, walk, builder) => {
        if (elem.attribs.alt) builder.addInline(elem.attribs.alt);
      },
    },
  })
    .replace(/[\u200b\u00ad\ufeff]/g, '')
    .trim();
}
// Nodemailer only receives owned buffers and allowlisted fields. In particular,
// paths, URLs, raw MIME headers and caller-supplied envelope options never pass.
export function compose({ html, text, attachments = [] }) {
  let total = 0;
  const images = new Set(),
    referenced = new Set();
  const files = attachments.map(({ filename, base64, contentType, cid }) => {
    check(
      !/[\p{Cc}\p{Cf}\\/]/u.test(filename) &&
        filename.trim() &&
        !/^\.{1,2}$/.test(filename),
    );
    check(
      /^[a-z0-9][a-z0-9.+_-]*\/[a-z0-9][a-z0-9.+_-]*$/i.test(contentType) &&
        !/^multipart\//i.test(contentType),
    );
    total += base64.length;
    check(total <= maxEncoded + 4 * (maxFiles - 1));
    const content = decode(base64);
    if (cid) {
      check(
        cidPattern.test(cid) &&
          !images.has(cid) &&
          imageType(content) === contentType,
      );
      images.add(cid);
    }
    return {
      filename,
      content,
      contentType,
      ...(cid
        ? { cid, contentDisposition: 'inline' }
        : { contentDisposition: 'attachment' }),
    };
  });
  check(files.reduce((n, f) => n + f.content.length, 0) <= maxOutgoing);
  let clean;
  if (html) {
    clean = sanitize(html, {
      allowedTags: [
        'p',
        'br',
        'div',
        'span',
        'b',
        'strong',
        'i',
        'em',
        'u',
        's',
        'h1',
        'h2',
        'h3',
        'h4',
        'h5',
        'h6',
        'ol',
        'ul',
        'li',
        'blockquote',
        'pre',
        'code',
        'hr',
        'table',
        'thead',
        'tbody',
        'tr',
        'td',
        'th',
        'a',
        'img',
      ],
      allowedAttributes: {
        a: ['href', 'title'],
        img: ['src', 'alt', 'width', 'height'],
      },
      allowedSchemes: ['https', 'mailto'],
      allowedSchemesByTag: { img: ['cid'] },
      allowProtocolRelative: false,
      transformTags: {
        img: (tagName, attribs) => {
          const cid = attribs.src?.slice(4);
          check(attribs.src?.startsWith('cid:') && images.has(cid));
          referenced.add(cid);
          return { tagName, attribs };
        },
        a: (tagName, attribs) => {
          if (attribs.href) check(/^(https:\/\/|mailto:)/i.test(attribs.href));
          return { tagName, attribs };
        },
      },
    });
    check(visible(clean) || referenced.size);
  }
  check(images.size === referenced.size);
  const fallback = text || (clean && (visible(clean) || '[Embedded image]'));
  check(fallback && fallback.length <= 12000);
  return {
    text: fallback,
    ...(clean ? { html: clean } : {}),
    ...(files.length ? { attachments: files } : {}),
  };
}
function page(text, offset = 0) {
  check(offset <= text.length);
  let end = Math.min(offset + 12000, text.length);
  if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1])) end--;
  return {
    text: text.slice(offset, end),
    truncated: end < text.length,
    nextOffset: end < text.length ? end : null,
  };
}
export function bodyParts(parsed) {
  const plain = parsed.text?.trim() || '';
  const html = parsed.html || '';
  check(html.length <= htmlLimit);
  let remoteImages = 0;
  const pictures = [];
  const files = [...(parsed.attachments || [])];
  const links = new Set();
  const safe =
    html &&
    sanitize(html, {
      allowedTags: [
        'br',
        'p',
        'div',
        'b',
        'strong',
        'em',
        'h1',
        'h2',
        'h3',
        'ol',
        'ul',
        'li',
        'blockquote',
        'pre',
        'table',
        'tr',
        'td',
        'th',
        'a',
        'img',
        'hr',
      ],
      allowedAttributes: { img: ['alt'] },
      nonTextTags: [
        'script',
        'style',
        'textarea',
        'option',
        'noscript',
        'head',
        'svg',
        'iframe',
        'template',
      ],
      transformTags: {
        img: (tagName, attribs) => {
          const src = attribs.src || '';
          if (/^(?:https?:)?\/\//i.test(src)) {
            remoteImages++;
            const tracking = ['width', 'height'].some((k) =>
              /^(?:0|1|2)(?:px)?$/i.test(attribs[k] || ''),
            );
            if (!tracking && pictures.length < 100 && src.length <= 4096)
              pictures.push(src);
          }
          const data =
            /^data:(image\/(?:png|jpeg|gif|webp));base64,(.+)$/i.exec(src);
          if (data && files.length < 100) {
            const content = Buffer.from(data[2], 'base64');
            if (imageType(content) === data[1])
              files.push({
                content,
                contentType: data[1],
                contentDisposition: 'inline',
              });
          }
          return { tagName, attribs };
        },
        a: (tagName, attribs) => {
          const url = attribs.href;
          if (
            links.size < 20 &&
            url?.length <= 512 &&
            /^https?:\/\//i.test(url)
          )
            links.add(url);
          return { tagName, attribs };
        },
      },
    });
  const rendered = safe ? visible(safe) : '';
  const score = (s) =>
    s.replace(/https?:\/\/\S+/gi, '').replace(/\s/g, '').length;
  const useHtml = !!rendered && (!plain || score(rendered) > score(plain));
  return {
    plain,
    rendered,
    files,
    remoteImages,
    pictures,
    links: [...links],
    text: useHtml ? rendered : plain,
    bodySource: useHtml ? 'html' : plain ? 'plain' : 'none',
  };
}
export function filtered(parts, privacy) {
  return [parts.plain, parts.rendered].some((s) => sensitive(s, privacy));
}
function describe(f, i) {
  const mime = /^[a-z0-9.+_-]+\/[a-z0-9.+_-]+$/i.test(f.contentType)
    ? f.contentType.toLowerCase()
    : 'application/octet-stream';
  return {
    index: i + 1,
    filename: f.filename?.replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 200),
    contentType: mime,
    bytes: f.content.length,
    inline: f.contentDisposition === 'inline' || !!f.related,
    cid: f.cid?.slice(0, 128),
  };
}
export async function readParts(parts, args, privacy = {}) {
  const { files, text, bodySource, links, remoteImages } = parts;
  const masking = redacting(privacy);
  const notice = masking ? redactionNotice : {};
  const restricted = {
    ...notice,
    status: 'redacted',
    notice: 'Only extracted text is available in Redact mode.',
  };
  const clean = (f) =>
    masking
      ? {
          index: f.index,
          bytes: f.bytes,
          inline: f.inline,
          filename: maskText(f.filename, privacy),
          contentType: maskText(f.contentType, privacy),
        }
      : f;
  const listed = files.map(describe);
  if (masking && (args.pdfPage || args.binary || args.remoteImage))
    return restricted;
  const blocked = (f) =>
    sensitive(f.filename, privacy) || sensitive(f.cid, privacy);
  if (args.pdfPage && (!args.attachment || args.offset || args.binary))
    throw Error();
  if (!args.attachment) {
    const eligible = (masking ? [] : parts.pictures || [])
      .filter((src) => !sensitive(src, privacy))
      .map((src) => imageTarget(src, privacy.imageHosts))
      .filter(Boolean);
    if (args.remoteImage) {
      check(!args.binary && !args.offset);
      const url = eligible[args.remoteImage - 1];
      if (!url)
        return {
          status: 'image_blocked',
          notice:
            'External image unavailable or outside the owner’s allowed hosts. No request made.',
        };
      try {
        const { type, bytes } = await fetchPicture(url);
        check(imageType(bytes) === type);
        return {
          host: url.hostname,
          image: {
            type: 'image',
            mimeType: type,
            data: bytes.toString('base64'),
          },
        };
      } catch {
        return {
          status: 'image_unavailable',
          notice: 'Image unavailable. Do not retry automatically.',
        };
      }
    }
    check(!args.binary);
    return {
      ...notice,
      ...page(maskText(text, privacy), args.offset),
      bodySource,
      remoteImages,
      ...(remoteImages
        ? {
            remoteImageNotice: masking
              ? 'External images withheld by Redact mode.'
              : 'External images were not loaded. Their contents are unknown. Loading can notify the sender. Request an eligible index only when the owner asks.',
            eligibleImages: eligible.map((u, i) => ({
              index: i + 1,
              host: u.hostname,
            })),
          }
        : {}),
      links: masking ? [] : links.filter((url) => !sensitive(url, privacy)),
      attachments: listed
        .slice(0, 100)
        .filter((f) => !blocked(f))
        .map(clean),
      attachmentCount: files.length,
      ...(!text
        ? {
            notice:
              'No readable body. Check attached files or images. Remote images were not fetched.',
          }
        : {}),
    };
  }
  check(!args.remoteImage);
  let attachment = listed[args.attachment - 1];
  if (!attachment) return { status: 'attachment_unavailable' };
  if (blocked(attachment)) return withheld;
  const f = files[args.attachment - 1],
    b = f.content,
    type = attachment.contentType;
  const offset = args.offset || 0;
  const pdf =
    type === 'application/pdf' || /\.pdf$/i.test(attachment.filename || '');
  attachment = clean(attachment);
  if (args.pdfPage && !pdf) return { status: 'not_pdf' };
  let value;
  if (
    type.startsWith('text/') ||
    [
      'application/json',
      'application/xml',
      'application/ics',
      'application/csv',
    ].includes(type)
  ) {
    const charset = f.headers?.get('content-type')?.params?.charset || 'utf8';
    value = iconv.decode(b, iconv.encodingExists(charset) ? charset : 'utf8');
    if (type === 'text/html') value = bodyParts({ html: value }).text;
  } else if (type === 'message/rfc822') {
    const nested = await simpleParser(b, parseOptions);
    const child = bodyParts(nested);
    if (hiddenContent(nested, privacy) || filtered(child, privacy))
      return withheld;
    value = child.text;
  } else if (
    type === 'application/pdf' ||
    /\.(?:pdf|docx|pptx|xlsx)$/i.test(attachment.filename || '')
  ) {
    try {
      value = await extract(
        b,
        type === 'application/pdf'
          ? 'pdf'
          : attachment.filename.split('.').pop().toLowerCase(),
      );
    } catch {
      return {
        attachment,
        status: 'document_unreadable',
        notice: 'Encrypted, oversized or unsupported document.',
      };
    }
  }
  if (sensitive(value, privacy)) return withheld;
  if (masking) {
    if (!value) return restricted;
    return { attachment, ...notice, ...page(maskText(value, privacy), offset) };
  }
  if (args.pdfPage) {
    try {
      const rendered = await extract(b, 'pdf', args.pdfPage);
      return {
        attachment,
        page: args.pdfPage,
        pages: rendered.pages,
        image: { type: 'image', mimeType: 'image/jpeg', data: rendered.jpeg },
      };
    } catch {
      return {
        attachment,
        status: 'page_unavailable',
        notice: 'PDF page unavailable or out of range.',
      };
    }
  }
  if (!args.binary) {
    if (value !== undefined)
      return {
        attachment,
        ...page(value, offset),
        ...(!value
          ? {
              notice:
                'No extractable text. For a scanned PDF, request pdfPage 1 to see the page image.',
            }
          : {}),
      };
    if (
      !offset &&
      imageTypes.includes(type) &&
      imageType(b) === type &&
      b.length <= MiB
    )
      return {
        attachment,
        image: { type: 'image', mimeType: type, data: b.toString('base64') },
      };
    return {
      attachment,
      notice:
        'Binary file. Request binary=true to retrieve base64 chunks. No OCR or malware scanning.',
    };
  }
  check(offset <= b.length);
  const chunk = b.subarray(offset, offset + 48 * 1024);
  return {
    attachment,
    base64: chunk.toString('base64'),
    nextOffset: offset + chunk.length < b.length ? offset + chunk.length : null,
  };
}
import { hiddenContent } from './privacy.js';
import { Worker } from 'node:worker_threads';
async function extract(bytes, format, page) {
  const worker = new Worker(new URL('./document.js', import.meta.url), {
    workerData: { bytes, format, page },
    resourceLimits: { maxOldGenerationSizeMb: 128 },
  });
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(Error()), 6000);
      worker.once('message', (value) =>
        (page ? value?.jpeg && value?.pages : typeof value === 'string')
          ? resolve(value)
          : reject(Error()),
      );
      worker.once('error', reject);
      worker.once('exit', () => reject(Error()));
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}
