import type { Diagram } from '@bigpicture/diagram-model';
import { EXPORT_FORMATS, TEXT_EXPORTERS, buildScene, sceneToSvg } from '@bigpicture/exporters';

/** A safe download name: lower-case words joined with dashes. */
export function fileName(title: string, extension: string): string {
  const base =
    title
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'diagram';
  return `${base}.${extension}`;
}

export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** An SVG as a data URL. Shown through <img>, so scripts in it can never run. */
export const svgDataUrl = (svg: string): string =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

const MAX_PNG_SIDE = 8000;

/** Rasterises the diagram in the browser (no server-side image libraries are needed). */
export async function renderPng(d: Diagram): Promise<Blob> {
  const scene = buildScene(d);
  const scale = Math.min(2, MAX_PNG_SIDE / Math.max(scene.width, scene.height, 1));
  const img = new Image();
  img.decoding = 'async';
  const loaded = new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('The diagram could not be rendered as an image'));
  });
  img.src = svgDataUrl(sceneToSvg(scene));
  await loaded;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(scene.width * scale));
  canvas.height = Math.max(1, Math.round(scene.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Your browser cannot draw images');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Could not create the PNG'))),
      'image/png',
    );
  });
}

/** Exports the diagram as currently shown (including unsaved edits). PDF is produced by the server. */
export async function exportLocally(
  d: Diagram,
  format: (typeof EXPORT_FORMATS)[number]['id'],
): Promise<void> {
  const info = EXPORT_FORMATS.find((f) => f.id === format);
  if (!info) return;
  if (format === 'png') {
    downloadBlob(fileName(d.title, 'png'), await renderPng(d));
  } else if (format !== 'pdf') {
    const text = TEXT_EXPORTERS[format](d);
    downloadBlob(fileName(d.title, info.extension), new Blob([text], { type: info.mime }));
  }
}
