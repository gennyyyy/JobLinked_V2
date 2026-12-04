import PDFDocument from 'pdfkit';

// The envelope is privacy-reviewed at the route boundary; this module only
// labels it for a human reader (ADR-030/031). No raw JSON is printed and dates
// stay ISO strings — parsing them could shift a day across timezones.
const BODY = '#111111';
const MUTED = '#444440';
const RULE = '#D9D9D9';
const INDENT = 12;

const label = (key) => key.replace(/_/g, ' ');
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isScalar = (v) => !isPlainObject(v) && !Array.isArray(v);
const scalar = (v) => {
  if (v == null) return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return String(v);
};

// '<key>: <value>' one level down from `depth`; objects recurse, arrays defer
// to valueLines so the numbered-block shape lives in one place.
function fieldLines(key, value, depth) {
  const indent = depth * INDENT;
  const text = `${label(key)}:`;
  if (Array.isArray(value)) {
    if (!value.length) return [{ text: `${text} —`, indent }];
    if (value.every(isScalar)) return [{ text: `${text} ${value.map(scalar).join(' · ')}`, indent }];
    return [{ text, indent }, ...valueLines(value, depth + 1)];
  }
  if (isPlainObject(value)) {
    const entries = Object.entries(value);
    if (!entries.length) return [{ text: `${text} —`, indent }];
    return [{ text, indent }, ...entries.flatMap(([k, v]) => fieldLines(k, v, depth + 1))];
  }
  return [{ text: `${text} ${scalar(value)}`, indent }];
}

// Any value at `depth`: objects as labelled lines, arrays as ` · ` lists or
// numbered blocks, empties as an em dash.
function valueLines(value, depth) {
  const indent = depth * INDENT;
  if (Array.isArray(value)) {
    if (!value.length) return [{ text: '—', indent }];
    if (value.every(isScalar)) return [{ text: value.map(scalar).join(' · '), indent }];
    return value.flatMap((item, i) => {
      const index = `${i + 1}.`;
      if (isPlainObject(item)) {
        const entries = Object.entries(item);
        if (!entries.length) return [{ text: `${index} —`, indent }];
        return [{ text: index, indent }, ...entries.flatMap(([k, v]) => fieldLines(k, v, depth + 1))];
      }
      return [{ text: `${index} ${scalar(item)}`, indent }];
    });
  }
  if (isPlainObject(value)) {
    const entries = Object.entries(value);
    if (!entries.length) return [{ text: '—', indent }];
    return entries.flatMap(([k, v]) => fieldLines(k, v, depth));
  }
  return [{ text: scalar(value), indent }];
}

export function renderAccountExportPdf(data = {}) {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 50, bottom: 50, left: 56, right: 56 },
    info: { Title: 'JobLinked Data Export' },
  });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;

  const write = (text, { size = 10, color = BODY, tracking = 0, indent = 0 } = {}) => {
    doc.font('Helvetica').fontSize(size).fillColor(color)
      .text(text, left + indent, doc.y, { width: width - indent, characterSpacing: tracking });
  };

  // Keep a heading or line off the bottom edge instead of orphaning it.
  const room = () => {
    if (doc.y > doc.page.height - doc.page.margins.bottom - 60) doc.addPage();
  };

  const rule = () => {
    doc.moveTo(left, doc.y).lineTo(left + width, doc.y)
      .lineWidth(0.75).strokeColor(RULE).stroke();
  };

  write('JobLinked — Data Export', { size: 18 });
  doc.y += 4;
  write(`Role: ${scalar(data.role)}`, { color: MUTED });
  write(`Exported: ${scalar(data.exported_at)}`, { color: MUTED });
  doc.y += 12;
  rule();
  doc.y += 16;

  let first = true;
  for (const [key, value] of Object.entries(data)) {
    if (key === 'exported_at' || key === 'role') continue;
    room();
    if (!first) doc.y += 20;
    first = false;
    write(label(key).toUpperCase(), { size: 11, color: MUTED, tracking: 3 });
    const ruleY = doc.y + 3;
    doc.moveTo(left, ruleY).lineTo(left + width, ruleY)
      .lineWidth(0.75).strokeColor(RULE).stroke();
    doc.y = ruleY + 8;
    for (const line of valueLines(value, 0)) {
      room();
      write(line.text, { indent: line.indent });
    }
  }

  doc.end();
  return done;
}
