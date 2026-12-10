import { buildScene, type Scene, type SceneNode } from './scene.js';

export const escapeXml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    // Characters that are not allowed in XML 1.0 documents.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

const FONT = 'font-family="Helvetica, Arial, sans-serif"';

function shapeSvg(n: SceneNode): string {
  const stroke = n.uncertain ? '#d97706' : '#475569';
  const dash = n.uncertain ? ' stroke-dasharray="6 4"' : '';
  const attrs = `fill="#ffffff" stroke="${stroke}" stroke-width="1.5"${dash}`;
  const cx = n.x + n.w / 2;
  const cy = n.y + n.h / 2;
  switch (n.shape) {
    case 'diamond':
      return `<polygon points="${cx},${n.y} ${n.x + n.w},${cy} ${cx},${n.y + n.h} ${n.x},${cy}" ${attrs}/>`;
    case 'pill':
      return `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${n.h / 2}" ${attrs}/>`;
    case 'ellipse':
      return `<ellipse cx="${cx}" cy="${cy}" rx="${n.w / 2}" ry="${n.h / 2}" ${attrs}/>`;
    case 'rounded':
      return `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="10" ${attrs}/>`;
    case 'cylinder': {
      const r = 8;
      return (
        `<path d="M${n.x},${n.y + r} a${n.w / 2},${r} 0 0 1 ${n.w},0 v${n.h - 2 * r} a${n.w / 2},${r} 0 0 1 ${-n.w},0 z" ${attrs}/>` +
        `<path d="M${n.x},${n.y + r} a${n.w / 2},${r} 0 0 0 ${n.w},0" fill="none" stroke="${stroke}" stroke-width="1.5"/>`
      );
    }
    default:
      return `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" ${attrs}/>`;
  }
}

export function sceneToSvg(scene: Scene): string {
  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${scene.width}" height="${scene.height}" viewBox="0 0 ${scene.width} ${scene.height}" role="img" aria-label="${escapeXml(scene.title)}">`,
    `<title>${escapeXml(scene.title)}</title>`,
    '<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#475569"/></marker></defs>',
    `<rect width="${scene.width}" height="${scene.height}" fill="#ffffff"/>`,
  );
  for (const g of scene.groups) {
    out.push(
      `<rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="8" fill="#f1f5f9" fill-opacity="0.7" stroke="#94a3b8" stroke-dasharray="4 3"/>`,
      `<text x="${g.x + 10}" y="${g.y + 17}" ${FONT} font-size="12" font-weight="bold" fill="#475569">${escapeXml(g.label)}</text>`,
    );
  }
  for (const e of scene.edges) {
    const pts = e.points
      .map((p) => `${Math.round(p.x * 10) / 10},${Math.round(p.y * 10) / 10}`)
      .join(' ');
    out.push(
      `<polyline points="${pts}" fill="none" stroke="#475569" stroke-width="1.5"${e.directed ? ' marker-end="url(#arrow)"' : ''}/>`,
    );
    if (e.label) {
      const w = Math.min(e.label.length, 40) * 6.5 + 8;
      out.push(
        `<rect x="${e.labelAt.x - w / 2}" y="${e.labelAt.y - 9}" width="${w}" height="16" rx="3" fill="#ffffff" fill-opacity="0.9"/>`,
        `<text x="${e.labelAt.x}" y="${e.labelAt.y + 3}" text-anchor="middle" ${FONT} font-size="11" fill="#334155">${escapeXml(e.label.length > 40 ? `${e.label.slice(0, 39)}…` : e.label)}</text>`,
      );
    }
  }
  for (const n of scene.nodes) {
    out.push(shapeSvg(n));
    const lineH = 15;
    const top = n.y + n.h / 2 - ((n.lines.length - 1) * lineH) / 2 + 4;
    n.lines.forEach((line, i) => {
      out.push(
        `<text x="${n.x + n.w / 2}" y="${top + i * lineH}" text-anchor="middle" ${FONT} font-size="13" fill="#0f172a">${escapeXml(line)}</text>`,
      );
    });
  }
  out.push('</svg>');
  return out.join('\n');
}

/** Renders a diagram as a standalone SVG document. */
export function toSvg(d: Parameters<typeof buildScene>[0]): string {
  return sceneToSvg(buildScene(d));
}
