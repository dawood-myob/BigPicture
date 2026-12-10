import PDFDocument from 'pdfkit';
import type { Diagram } from '@bigpicture/diagram-model';
import { buildScene, type Scene, type SceneNode } from './scene.js';

// The built-in PDF fonts only cover Latin-1; anything else would render as garbage.
const latin = (s: string): string => s.replace(/[^\u0020-\u007E\u00A1-\u00FF]/g, '?');

function nodePath(doc: PDFKit.PDFDocument, n: SceneNode): void {
  const cx = n.x + n.w / 2;
  const cy = n.y + n.h / 2;
  switch (n.shape) {
    case 'diamond':
      doc.polygon([cx, n.y], [n.x + n.w, cy], [cx, n.y + n.h], [n.x, cy]);
      break;
    case 'pill':
      doc.roundedRect(n.x, n.y, n.w, n.h, n.h / 2);
      break;
    case 'ellipse':
      doc.ellipse(cx, cy, n.w / 2, n.h / 2);
      break;
    case 'rounded':
      doc.roundedRect(n.x, n.y, n.w, n.h, 10);
      break;
    case 'cylinder':
      doc.roundedRect(n.x, n.y, n.w, n.h, 8);
      break;
    default:
      doc.rect(n.x, n.y, n.w, n.h);
  }
}

function drawScene(doc: PDFKit.PDFDocument, scene: Scene): void {
  for (const g of scene.groups) {
    doc
      .save()
      .roundedRect(g.x, g.y, g.w, g.h, 8)
      .dash(4, { space: 3 })
      .fillOpacity(0.7)
      .fillAndStroke('#f1f5f9', '#94a3b8')
      .restore();
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor('#475569')
      .text(latin(g.label), g.x + 10, g.y + 7, { width: g.w - 20, lineBreak: false });
  }
  for (const e of scene.edges) {
    const [first, ...rest] = e.points;
    if (!first || rest.length === 0) continue;
    doc.save().lineWidth(1.2).strokeColor('#475569').moveTo(first.x, first.y);
    for (const p of rest) doc.lineTo(p.x, p.y);
    doc.stroke();
    const last = rest[rest.length - 1];
    const prev = rest.length > 1 ? (rest[rest.length - 2] as { x: number; y: number }) : first;
    if (e.directed && last) {
      const angle = Math.atan2(last.y - prev.y, last.x - prev.x);
      const size = 8;
      const p = (a: number): [number, number] => [
        last.x - size * Math.cos(angle + a),
        last.y - size * Math.sin(angle + a),
      ];
      doc.polygon([last.x, last.y], p(0.4), p(-0.4)).fill('#475569');
    }
    doc.restore();
    if (e.label) {
      const text = latin(e.label.length > 40 ? `${e.label.slice(0, 39)}…` : e.label);
      doc.font('Helvetica').fontSize(8.5);
      const w = doc.widthOfString(text) + 8;
      doc
        .save()
        .rect(e.labelAt.x - w / 2, e.labelAt.y - 8, w, 13)
        .fillOpacity(0.9)
        .fill('#ffffff')
        .restore();
      doc.fillColor('#334155').text(text, e.labelAt.x - w / 2, e.labelAt.y - 5, {
        width: w,
        align: 'center',
        lineBreak: false,
      });
    }
  }
  for (const n of scene.nodes) {
    doc.save().lineWidth(1.2);
    if (n.uncertain) doc.dash(5, { space: 3 });
    nodePath(doc, n);
    doc.fillAndStroke('#ffffff', n.uncertain ? '#d97706' : '#475569').restore();
    doc.font('Helvetica').fontSize(10).fillColor('#0f172a');
    const lineH = 12;
    const top = n.y + n.h / 2 - (n.lines.length * lineH) / 2 + 1;
    n.lines.forEach((line, i) => {
      doc.text(latin(line), n.x, top + i * lineH, {
        width: n.w,
        align: 'center',
        lineBreak: false,
      });
    });
  }
}

/** Renders a diagram as a single-page PDF sized to the diagram. */
export function toPdf(d: Diagram): Promise<Uint8Array> {
  const scene = buildScene(d);
  const header = 28;
  const doc = new PDFDocument({
    size: [Math.max(200, scene.width), Math.max(120, scene.height + header)],
    margin: 0,
    info: { Title: latin(d.title), Producer: 'BigPicture', Creator: 'BigPicture' },
    compress: true,
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Uint8Array>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));
    doc.on('error', reject);
  });
  doc
    .font('Helvetica-Bold')
    .fontSize(11)
    .fillColor('#0f172a')
    .text(latin(d.title), 12, 10, { width: scene.width - 24, lineBreak: false });
  doc.translate(0, header);
  drawScene(doc, scene);
  doc.end();
  return done;
}
