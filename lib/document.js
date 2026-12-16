import { parentPort, workerData } from 'node:worker_threads';
import { unzipSync } from 'fflate';
import { Parser } from 'htmlparser2';
const { bytes, format } = workerData;
let text = '';
function add(s) {
  if (text.length + s.length > 2000000) throw Error();
  text += s;
}
async function pdf() {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({
    data: new Uint8Array(bytes),
    maxImageSize: 16000000,
    verbosity: 0,
    useSystemFonts: false,
    isEvalSupported: false,
    disableFontFace: true,
    useWorkerFetch: false,
    disableAutoFetch: true,
  }).promise;
  if (doc.numPages > 150) throw Error();
  if (workerData.page) {
    const page = await doc.getPage(workerData.page);
    const original = page.getViewport({ scale: 1 });
    const scale = Math.min(3, 1600 / Math.max(original.width, original.height));
    const viewport = page.getViewport({ scale });
    const { createCanvas } = await import('@napi-rs/canvas');
    const canvas = createCanvas(
      Math.max(1, Math.floor(viewport.width)),
      Math.max(1, Math.floor(viewport.height)),
    );
    await page.render({
      canvasContext: canvas.getContext('2d'),
      viewport,
      annotationMode: 0,
    }).promise;
    const jpeg = canvas.toBuffer('image/jpeg', 85);
    if (jpeg.length > 1024 * 1024) throw Error();
    return { pages: doc.numPages, jpeg: jpeg.toString('base64') };
  }
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    for (const item of (await page.getTextContent()).items)
      if (item.str) add(item.str + (item.hasEOL ? '\n' : ' '));
    add('\n');
    page.cleanup();
  }
}
function office() {
  const patterns = {
    docx: /^word\/(document|header\d+|footer\d+)\.xml$/,
    pptx: /^ppt\/slides\/slide\d+\.xml$/,
    xlsx: /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/,
  };
  let total = 0,
    count = 0;
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (!patterns[format].test(f.name)) return false;
      total += f.originalSize;
      if (total > 8 * 1024 * 1024 || ++count > 200 || f.originalSize < 1)
        throw Error();
      return true;
    },
  });
  if (!count) throw Error();
  const shared = [];
  for (const name of Object.keys(files).sort((a, b) =>
    a.localeCompare(b, 'en', { numeric: true }),
  )) {
    const strings = name === 'xl/sharedStrings.xml';
    let cell = '',
      kind = '',
      capture = false;
    new Parser(
      {
        onopentag(tag, attrs) {
          if (tag === 'c' || tag === 'si') {
            kind = attrs.t;
            cell = '';
          }
          capture = ['w:t', 'a:t', 't', 'v'].includes(tag);
        },
        ontext(v) {
          if (capture) {
            if (format === 'xlsx') cell += v;
            else add(v);
          }
        },
        onclosetag(tag) {
          capture = false;
          if (strings && tag === 'si') shared.push(cell);
          if (tag === 'c')
            add((kind === 's' ? (shared[Number(cell)] ?? '') : cell) + '\t');
          if (['row', 'w:p', 'a:p', 'w:br'].includes(tag)) add('\n');
        },
      },
      { xmlMode: true, decodeEntities: true },
    ).end(Buffer.from(files[name]).toString('utf8'));
    add('\n');
  }
}
try {
  const rendered = format === 'pdf' ? await pdf() : office();
  parentPort.postMessage(rendered ?? text.trim());
} catch {
  parentPort.postMessage(null);
}
