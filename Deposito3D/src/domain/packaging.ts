/**
 * Maestro de embalajes: medidas reales de caja y pallet por número de parte.
 *
 * El reporte de stock de QAD dice QUÉ hay y DÓNDE, pero no las medidas. Las medidas vienen de una
 * planilla aparte (por ejemplo "IMPORTADOS SMRC", hoja "All Parts") que se carga una vez y se
 * completa cuando entra una pieza nueva. Se cruzan por número de parte.
 */
import type { CellValue, Sheet } from '../data/import/xlsx';

/** Medidas en metros: frente × alto × fondo no importa acá; se guarda largo, ancho, alto. */
export interface Dims {
  l: number;
  w: number;
  h: number;
}

export interface PackSpec {
  partNumber: string;
  description?: string;
  /** Piezas por caja (std pack). */
  stdPack?: number;
  /** Caja (embalaje primario). */
  box?: Dims;
  /** Piezas por pallet. */
  perPallet?: number;
  /** Cajas por pallet. */
  boxesPerPallet?: number;
  /** Pallet completo, con la carga (embalaje secundario). */
  pallet?: Dims;
  stackable?: boolean;
  /** Cuántos pallets se pueden apilar. */
  maxStack?: number;
  /** Tipo de embalaje tal como viene en la planilla. */
  container?: string;
  returnable?: boolean;
  supplier?: string;
  origin?: string;
}

export interface Packaging {
  label: string;
  loadedAt: string;
  specs: Record<string, PackSpec>;
}

/** Clave de cruce: sin espacios y en mayúsculas (los PN vienen con formatos distintos). */
export const packKey = (pn: string) => pn.replace(/\s+/g, '').toUpperCase();

export function specFor(pack: Packaging | null, pn: string): PackSpec | undefined {
  return pack?.specs[packKey(pn)];
}

const norm = (v: CellValue | undefined) =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

function num(v: CellValue | undefined): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : undefined;
  if (typeof v !== 'string') return undefined;
  const m = v.replace(/ /g, ' ').match(/-?\d+(?:[.,]\d+)?/);
  if (!m) return undefined;
  const n = Number(m[0].replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function yesNo(v: CellValue | undefined): boolean | undefined {
  const s = norm(v);
  if (!s) return undefined;
  if (/^(y|yes|si|sim|s)\b/.test(s)) return true;
  if (/^(n|no|nao)\b/.test(s)) return false;
  return undefined;
}

/** Medidas a metros: si no hay unidad clara, un valor mayor a 5 se toma como centímetros. */
function toM(v: number | undefined, unit: 'cm' | 'm' | '?'): number | undefined {
  if (v == null) return undefined;
  if (unit === 'cm') return v / 100;
  if (unit === 'm') return v;
  return v > 5 ? v / 100 : v;
}

const unitOf = (header: string): 'cm' | 'm' | '?' => (/\(cm\)/.test(header) ? 'cm' : /\(m\)/.test(header) ? 'm' : '?');

interface Layout {
  headerRow: number;
  pn: number;
  desc?: number;
  stdPack?: number;
  perPallet?: number;
  boxesPerPallet?: number;
  stackable?: number;
  maxStack?: number;
  returnable?: number;
  container?: number;
  supplier?: number;
  origin?: number;
  /** Primer grupo de largo/ancho/alto = caja; segundo grupo = pallet. */
  box: { l?: number; w?: number; h?: number; unit: Array<'cm' | 'm' | '?'> };
  pallet: { l?: number; w?: number; h?: number; unit: Array<'cm' | 'm' | '?'> };
}

/** Busca la fila de títulos y las columnas de una hoja de embalajes. */
function detect(rows: CellValue[][]): Layout | null {
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const h = Array.from(rows[r] ?? [], (x) => norm(x));
    const pn = h.findIndex((x) => /^(pn ?smrc|pn|part ?number|numero de parte|item|producto)$/.test(x));
    const std = h.findIndex((x) => x.includes('std pack') || x.includes('parts / packaging'));
    if (pn < 0 || std < 0) continue;
    const find = (re: RegExp) => {
      const i = h.findIndex((x) => re.test(x));
      return i < 0 ? undefined : i;
    };
    const dimCols = (re: RegExp) => h.map((x, i) => (re.test(x) ? i : -1)).filter((i) => i >= 0);
    const ls = dimCols(/^(lenght|length|largo|comprimento)\b/);
    const ws = dimCols(/^(width|ancho|largura)\b/);
    const hs = dimCols(/^(height|alto|altura)\b/);
    const raw = rows[r] ?? [];
    const unit = (i?: number) => (i == null ? '?' : unitOf(norm(raw[i])));
    return {
      headerRow: r,
      pn,
      desc: find(/^(description|descripcion|descricao)/),
      stdPack: std,
      perPallet: find(/parts ?\/ ?container|piezas por pallet|parts per pallet/),
      boxesPerPallet: find(/total packaging per pallet|cajas por pallet/),
      stackable: find(/stackable|apilable/),
      maxStack: find(/max stacking|apilamiento/),
      returnable: find(/expendable|returnable|retornable/),
      container: find(/container type|tipo de embalaje/),
      supplier: find(/^(supplier|proveedor|fornecedor)/),
      origin: find(/^(origen|origin|origem)/),
      box: { l: ls[0], w: ws[0], h: hs[0], unit: [unit(ls[0]), unit(ws[0]), unit(hs[0])] },
      pallet: { l: ls[1], w: ws[1], h: hs[1], unit: [unit(ls[1]), unit(ws[1]), unit(hs[1])] },
    };
  }
  return null;
}

function dims(row: CellValue[], g: Layout['box']): Dims | undefined {
  const l = toM(num(row[g.l ?? -1]), g.unit[0]);
  const w = toM(num(row[g.w ?? -1]), g.unit[1]);
  const h = toM(num(row[g.h ?? -1]), g.unit[2]);
  return l && w && h ? { l, w, h } : undefined;
}

export interface PackagingParse {
  specs: Record<string, PackSpec>;
  sheet: string;
  rows: number;
  /** Filas con número de parte pero sin medidas de pallet ni de caja. */
  withoutDims: number;
}

/** Lee la hoja de embalajes que mejor coincide (por ejemplo "All Parts"). */
export function parsePackaging(sheets: Sheet[]): PackagingParse | null {
  let best: { sheet: Sheet; lay: Layout } | null = null;
  for (const sheet of sheets) {
    const lay = detect(sheet.rows);
    if (lay && (!best || sheet.rows.length > best.sheet.rows.length)) best = { sheet, lay };
  }
  if (!best) return null;
  const { sheet, lay } = best;
  const specs: Record<string, PackSpec> = {};
  let rows = 0;
  let withoutDims = 0;
  for (const row of sheet.rows.slice(lay.headerRow + 1)) {
    const pnRaw = row?.[lay.pn];
    if (pnRaw == null || String(pnRaw).trim() === '') continue;
    const partNumber = String(pnRaw).trim();
    const at = (i?: number) => (i == null ? undefined : row[i]);
    const text = (i?: number) => {
      const s = String(at(i) ?? '').trim();
      return s || undefined;
    };
    const spec: PackSpec = {
      partNumber,
      description: text(lay.desc),
      stdPack: num(at(lay.stdPack)),
      box: dims(row, lay.box),
      perPallet: num(at(lay.perPallet)),
      boxesPerPallet: num(at(lay.boxesPerPallet)),
      pallet: dims(row, lay.pallet),
      stackable: yesNo(at(lay.stackable)),
      maxStack: num(at(lay.maxStack)),
      container: text(lay.container),
      returnable: /returnable|retornable/.test(norm(at(lay.returnable))) || undefined,
      supplier: text(lay.supplier),
      origin: text(lay.origin),
    };
    rows++;
    if (!spec.box && !spec.pallet) withoutDims++;
    specs[packKey(partNumber)] = spec;
  }
  return { specs, sheet: sheet.name, rows, withoutDims };
}

/** Clase de carga según el tipo de embalaje de la planilla. */
export function loadKindFor(spec: PackSpec): 'carton' | 'plastico' | 'klt' {
  const c = norm(spec.container);
  if (spec.returnable || /klt|plastic box|caja plastica|bin\b/.test(c)) return 'klt';
  if (/plastic/.test(c) && !/bag/.test(c)) return 'plastico';
  return 'carton';
}
