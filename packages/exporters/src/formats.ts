import type { Diagram } from '@bigpicture/diagram-model';
import { toDrawio } from './drawio.js';
import { toMarkdown } from './markdown.js';
import { toMermaid } from './mermaid.js';
import { toPlantUml } from './plantuml.js';
import { toSvg } from './svg.js';

export type ExportFormat = 'svg' | 'png' | 'pdf' | 'mermaid' | 'plantuml' | 'drawio' | 'markdown';
export type ImportFormat = 'mermaid' | 'plantuml' | 'drawio';

export interface FormatInfo {
  id: ExportFormat;
  label: string;
  mime: string;
  extension: string;
  /** Produced in the browser, not by the API. */
  clientSide?: boolean;
}

export const EXPORT_FORMATS: readonly FormatInfo[] = [
  { id: 'png', label: 'PNG image', mime: 'image/png', extension: 'png', clientSide: true },
  { id: 'svg', label: 'SVG image', mime: 'image/svg+xml', extension: 'svg' },
  { id: 'pdf', label: 'PDF document', mime: 'application/pdf', extension: 'pdf' },
  { id: 'mermaid', label: 'Mermaid', mime: 'text/plain', extension: 'mmd' },
  { id: 'plantuml', label: 'PlantUML', mime: 'text/plain', extension: 'puml' },
  { id: 'drawio', label: 'draw.io', mime: 'application/vnd.jgraph.mxfile', extension: 'drawio' },
  { id: 'markdown', label: 'Markdown summary', mime: 'text/markdown', extension: 'md' },
];

export const IMPORT_FORMATS: readonly { id: ImportFormat; label: string; accept: string }[] = [
  { id: 'mermaid', label: 'Mermaid flowchart', accept: '.mmd,.mermaid,.txt,.md' },
  { id: 'plantuml', label: 'PlantUML', accept: '.puml,.plantuml,.txt' },
  { id: 'drawio', label: 'draw.io (uncompressed)', accept: '.drawio,.xml' },
];

export const isExportFormat = (v: string): v is ExportFormat =>
  EXPORT_FORMATS.some((f) => f.id === v);
export const isImportFormat = (v: string): v is ImportFormat =>
  IMPORT_FORMATS.some((f) => f.id === v);

/** Text exporters. PDF lives in `@bigpicture/exporters/pdf` (it needs Node), PNG is rendered in the browser. */
export const TEXT_EXPORTERS: Record<
  'svg' | 'mermaid' | 'plantuml' | 'drawio' | 'markdown',
  (d: Diagram) => string
> = {
  svg: toSvg,
  mermaid: (d) => toMermaid(d),
  plantuml: toPlantUml,
  drawio: toDrawio,
  markdown: toMarkdown,
};
