import { inflateSync } from 'node:zlib';

/**
 * Reads the text of a PDF the server wrote (pdfkit output: Type0 fonts with Identity-H encoding
 * and a ToUnicode map, Flate-compressed content streams). Enough for tests to check that words
 * and Turkish letters are really in the document; not a general PDF reader.
 */

interface PdfObject {
  dict: string;
  stream: Buffer | null;
}

export function pdfObjects(pdf: Buffer): Map<number, PdfObject> {
  const text = pdf.toString('latin1');
  const objects = new Map<number, PdfObject>();
  const header = /(\d+) 0 obj/g;
  let match: RegExpExecArray | null;
  while ((match = header.exec(text))) {
    const id = Number(match[1]);
    const start = match.index + match[0].length;
    const endobj = text.indexOf('endobj', start);
    const streamAt = text.indexOf('stream', start);
    if (streamAt !== -1 && streamAt < endobj) {
      const dict = text.slice(start, streamAt);
      const length = Number(/\/Length (\d+)/.exec(dict)?.[1] ?? 0);
      let dataStart = streamAt + 'stream'.length;
      if (text[dataStart] === '\r') dataStart++;
      if (text[dataStart] === '\n') dataStart++;
      const raw = pdf.subarray(dataStart, dataStart + length);
      objects.set(id, { dict, stream: dict.includes('/FlateDecode') ? inflateSync(raw) : raw });
      header.lastIndex = text.indexOf('endobj', dataStart + length) + 'endobj'.length;
    } else {
      objects.set(id, { dict: text.slice(start, endobj), stream: null });
      header.lastIndex = endobj + 'endobj'.length;
    }
  }
  return objects;
}

function utf16(hex: string): string {
  let result = '';
  for (let i = 0; i + 4 <= hex.length; i += 4) result += String.fromCharCode(Number.parseInt(hex.slice(i, i + 4), 16));
  return result;
}

/** Glyph id → text, from a ToUnicode CMap. */
function parseCMap(cmap: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1]!.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(Number.parseInt(pair[1]!, 16), utf16(pair[2]!));
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const range of block[1]!.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(\[[^\]]*\]|<[0-9a-fA-F]+>)/g)) {
      const from = Number.parseInt(range[1]!, 16);
      const to = Number.parseInt(range[2]!, 16);
      const target = range[3]!;
      if (target.startsWith('[')) {
        // Ligatures map to several characters: <0066 0069> is "fi".
        [...target.matchAll(/<([0-9a-fA-F\s]*)>/g)].forEach((entry, index) => map.set(from + index, utf16(entry[1]!.replace(/\s+/g, ''))));
      } else {
        const first = Number.parseInt(target.slice(1, -1), 16);
        for (let code = from; code <= to; code++) map.set(code, String.fromCharCode(first + code - from));
      }
    }
  }
  return map;
}

/** All the text of the document, in drawing order, without layout (spaces between drawn runs). */
export function pdfText(pdf: Buffer): string {
  const objects = pdfObjects(pdf);
  const fonts = new Map<string, Map<number, string>>();
  for (const object of objects.values()) {
    for (const ref of object.dict.matchAll(/\/(F\d+) (\d+) 0 R/g)) {
      const font = objects.get(Number(ref[2]));
      const toUnicode = font && /\/ToUnicode (\d+) 0 R/.exec(font.dict);
      const cmap = toUnicode && objects.get(Number(toUnicode[1]))?.stream;
      if (cmap) fonts.set(ref[1]!, parseCMap(cmap.toString('latin1')));
    }
  }
  const parts: string[] = [];
  for (const object of objects.values()) {
    const content = object.stream?.toString('latin1');
    if (!content || !content.includes(' Tf')) continue;
    let font: Map<number, string> | undefined;
    for (const token of content.matchAll(/\/(F\d+) [\d.]+ Tf|\[([^\]]*)\]\s*TJ|<([0-9a-fA-F]*)>\s*Tj/g)) {
      if (token[1]) {
        font = fonts.get(token[1]);
        continue;
      }
      const hexes = token[2] !== undefined ? [...token[2].matchAll(/<([0-9a-fA-F]*)>/g)].map((entry) => entry[1]!) : [token[3]!];
      let run = '';
      for (const hex of hexes) {
        for (let i = 0; i + 4 <= hex.length; i += 4) run += font?.get(Number.parseInt(hex.slice(i, i + 4), 16)) ?? '';
      }
      parts.push(run);
    }
  }
  return parts.join(' ');
}

/** Text without any whitespace, to find phrases however the lines were broken. */
export function squeeze(text: string): string {
  return text.replace(/\s+/g, '');
}
