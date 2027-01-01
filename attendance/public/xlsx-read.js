// Reads the text of an .xlsx file in the browser: no library, nothing leaves the device until it is saved.

async function unzip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip');
  const files = new Map();
  let at = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    const method = v.getUint16(at + 10, true);
    const size = v.getUint32(at + 20, true);
    const nameLength = v.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const local = v.getUint32(at + 42, true);
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    files.set(name, { method, data: bytes.subarray(start, start + size) });
    at += 46 + nameLength + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return async name => {
    const f = files.get(name);
    if (!f) return null;
    const stream = f.method === 0 ? new Blob([f.data]).stream() : new Blob([f.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new DOMParser().parseFromString(await new Response(stream).text(), 'application/xml');
  };
}

const all = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];
/** The text of a cell or shared string, without the phonetic guides some files carry. */
const textOf = node => all(node, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('');

function columnOf(ref) {
  let n = 0;
  for (const c of ref.replace(/\d+/, '')) n = n * 26 + c.charCodeAt(0) - 64;
  return n - 1;
}

/** Every sheet, in order, as rows of text. */
export async function readSheets(file) {
  try {
    const open = await unzip(new Uint8Array(await file.arrayBuffer()));
    const shared = await open('xl/sharedStrings.xml');
    const strings = shared ? all(shared, 'si').map(textOf) : [];
    const targets = new Map(all(await open('xl/_rels/workbook.xml.rels'), 'Relationship').map(r => [r.getAttribute('Id'), r.getAttribute('Target')]));
    const sheets = [];
    for (const s of all(await open('xl/workbook.xml'), 'sheet')) {
      const target = targets.get([...s.attributes].find(a => a.localName === 'id' && a.prefix)?.value) ?? '';
      const xml = await open(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
      if (!xml) continue;
      sheets.push(all(xml, 'row').map(row => {
        const cells = [];
        for (const c of all(row, 'c')) {
          const value = all(c, 'v')[0]?.textContent ?? '';
          const type = c.getAttribute('t');
          cells[c.hasAttribute('r') ? columnOf(c.getAttribute('r')) : cells.length] = type === 's' ? strings[Number(value)] ?? '' : type === 'inlineStr' ? textOf(c) : value;
        }
        return Array.from(cells, x => x ?? '');
      }));
    }
    return sheets;
  } catch {
    throw new Error('This file could not be read. Save it from Excel as .xlsx and try again.');
  }
}
