// A very small PDF writer: pages of fixed-width text (Courier), with bold lines. It exists so "Download summary PDF" works
// in the browser with no library. Output is plain ASCII PDF 1.4 with a correct cross-reference table.

export interface PdfLine {
  text: string
  bold?: boolean
}

const PAGE_W = 612 // US Letter, points
const PAGE_H = 792
const MARGIN = 48
const FONT_SIZE = 9
const LEADING = 12
/** Courier is 0.6 em wide. */
const CHAR_W = FONT_SIZE * 0.6
export const CHARS_PER_LINE = Math.floor((PAGE_W - 2 * MARGIN) / CHAR_W)
export const LINES_PER_PAGE = Math.floor((PAGE_H - 2 * MARGIN) / LEADING)

/** Keeps only what the base fonts can show; anything else becomes "?". */
function clean(s: string): string {
  let out = ''
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 63
    out += c >= 32 && c <= 126 ? ch : c === 160 ? ' ' : c === 0x2013 || c === 0x2014 ? '-' : c === 0x2019 || c === 0x2018 ? "'" : '?'
  }
  return out
}

const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')

/** Splits a line that is too long, so nothing runs off the page. */
function wrap(line: PdfLine): PdfLine[] {
  const text = clean(line.text)
  if (text.length <= CHARS_PER_LINE) return [{ text, bold: line.bold }]
  const out: PdfLine[] = []
  let rest = text
  while (rest.length > CHARS_PER_LINE) {
    let cut = rest.lastIndexOf(' ', CHARS_PER_LINE)
    if (cut < CHARS_PER_LINE / 2) cut = CHARS_PER_LINE
    out.push({ text: rest.slice(0, cut), bold: line.bold })
    rest = rest.slice(cut).trimStart()
  }
  if (rest) out.push({ text: rest, bold: line.bold })
  return out
}

/** Builds the PDF bytes. A footer with the page number is added to every page. */
export function buildTextPdf(lines: PdfLine[], footer: string): Uint8Array {
  const wrapped = lines.flatMap(wrap)
  const pages: PdfLine[][] = []
  for (let i = 0; i < wrapped.length; i += LINES_PER_PAGE) pages.push(wrapped.slice(i, i + LINES_PER_PAGE))
  if (pages.length === 0) pages.push([])

  // Object numbers: 1 catalog, 2 pages, 3 regular font, 4 bold font, then a page object and a content object per page.
  const objects: string[] = []
  const pageIds: number[] = []
  const firstPage = 5
  pages.forEach((_, i) => pageIds.push(firstPage + i * 2))

  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>'
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>'

  pages.forEach((page, i) => {
    const pageId = pageIds[i]
    const contentId = pageId + 1
    let stream = 'BT\n'
    stream += `${LEADING} TL\n${MARGIN} ${PAGE_H - MARGIN - FONT_SIZE} Td\n`
    let bold = false
    stream += `/F1 ${FONT_SIZE} Tf\n`
    for (const l of page) {
      if (!!l.bold !== bold) {
        bold = !!l.bold
        stream += `/F${bold ? 2 : 1} ${FONT_SIZE} Tf\n`
      }
      stream += `(${esc(l.text)}) Tj T*\n`
    }
    stream += 'ET\n'
    stream += `BT\n/F1 8 Tf\n${MARGIN} ${MARGIN - 20} Td\n(${esc(clean(`${footer}   Page ${i + 1} of ${pages.length}`))}) Tj\nET\n`
    objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`
    objects[contentId] = `<< /Length ${stream.length} >>\nstream\n${stream}endstream`
  })

  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = out.length
    out += `${id} 0 obj\n${objects[id]}\nendobj\n`
  }
  const xref = out.length
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`
  for (let id = 1; id < objects.length; id++) out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`

  const bytes = new Uint8Array(out.length)
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff
  return bytes
}
