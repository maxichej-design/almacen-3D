import { useMemo, useState } from 'react';
import { readCsv, toCsv } from '../../data/import/csv';
import { readXlsx, type Sheet } from '../../data/import/xlsx';
import { formatDate, todayIso } from '../../domain/inventory';
import { packKey, parsePackaging } from '../../domain/packaging';
import { useStore } from '../../state/store';
import { downloadFile, fmtNum } from '../format';

/**
 * Maestro de embalajes: planilla aparte (por ejemplo la de importados) con la medida de la caja,
 * el std pack y el pallet de cada pieza. Se cruza con el reporte de stock por Nº de parte, así el
 * reporte del sistema sigue igual y las medidas se cargan una sola vez.
 */
export function PackagingSection() {
  const inventory = useStore((s) => s.inventory);
  const pack = useStore((s) => s.packaging);
  const loadPackaging = useStore((s) => s.loadPackaging);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  /** Piezas del stock actual con y sin medida en el maestro. */
  const cover = useMemo(() => {
    const qty = new Map<string, { pn: string; desc?: string; qty: number; locs: number }>();
    for (const r of inventory.records) {
      const k = packKey(r.partNumber);
      const e = qty.get(k) ?? { pn: r.partNumber, desc: r.description, qty: 0, locs: 0 };
      e.qty += r.qty;
      e.locs++;
      qty.set(k, e);
    }
    const all = [...qty.entries()];
    const missing = all.filter(([k]) => !pack?.specs[k]).map(([, v]) => v).sort((a, b) => b.locs - a.locs);
    return { total: all.length, withDims: all.length - missing.length, missing };
  }, [inventory, pack]);

  const onFile = async (file: File) => {
    setError(null);
    setMsg(null);
    setBusy(true);
    try {
      const name = file.name.toLowerCase();
      let sheets: Sheet[];
      if (name.endsWith('.xlsb') || name.endsWith('.xls')) {
        throw new Error('Este formato no es compatible. Guardalo como .xlsx o .csv.');
      } else if (name.endsWith('.csv') || name.endsWith('.txt')) {
        sheets = [{ name: file.name, rows: readCsv(await file.text()) }];
      } else {
        sheets = readXlsx(await file.arrayBuffer());
      }
      const parsed = parsePackaging(sheets);
      if (!parsed || !Object.keys(parsed.specs).length)
        throw new Error('No encontré las columnas de Nº de parte y std pack / medidas. ¿Es la planilla de embalajes?');
      const ok = loadPackaging({ label: file.name, loadedAt: todayIso(), specs: parsed.specs });
      const n = Object.keys(parsed.specs).length;
      setMsg(
        `${fmtNum(n)} piezas cargadas de la hoja "${parsed.sheet}"` +
          (parsed.withoutDims ? ` (${fmtNum(parsed.withoutDims)} sin medida de caja ni pallet)` : '') +
          (ok ? '.' : '. Atención: no se pudo guardar en esta PC, se pierde al cerrar.'),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const exportMissing = () =>
    downloadFile(
      'piezas-sin-medida.csv',
      toCsv([
        ['PN', 'Descripción', 'Ubicaciones', 'Cantidad', 'Std pack', 'Largo caja (cm)', 'Ancho caja (cm)', 'Alto caja (cm)', 'Piezas por pallet', 'Largo pallet (m)', 'Ancho pallet (m)', 'Alto pallet (m)', 'Apilable (Yes/No)'],
        ...cover.missing.map((m) => [m.pn, m.desc ?? '', m.locs, m.qty]),
      ]),
    );

  return (
    <>
      <h3>Maestro de embalajes</h3>
      <p className="small">
        Planilla con la medida real de cada pieza: caja (std pack), pallet, piezas por pallet y si se apila. Se cruza con el stock por Nº de
        parte, así el reporte del sistema no cambia. Cuando entra una pieza nueva, se agrega a esta planilla y se vuelve a subir.
      </p>
      <div className="source-box">
        <div>
          <span className="muted small">Maestro actual</span>
          <div>
            <b>{pack ? pack.label : 'Sin cargar'}</b>
          </div>
          <div className="muted small">
            {pack
              ? `${fmtNum(Object.keys(pack.specs).length)} piezas · cargado el ${formatDate(pack.loadedAt)}`
              : 'Los pallets se dibujan con una medida estándar.'}
          </div>
        </div>
        {pack &&
          (confirmClear ? (
            <span className="confirm">
              <span className="small">¿Quitar el maestro?</span>
              <button
                className="danger"
                onClick={() => {
                  loadPackaging(null);
                  setConfirmClear(false);
                  setMsg(null);
                }}
              >
                Sí, quitar
              </button>
              <button onClick={() => setConfirmClear(false)}>Cancelar</button>
            </span>
          ) : (
            <button onClick={() => setConfirmClear(true)}>Quitar</button>
          ))}
      </div>
      <label className={`dropzone ${busy ? 'busy' : ''}`}>
        <input
          type="file"
          accept=".xlsx,.csv,.txt,.xlsb,.xls"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onFile(f);
            e.target.value = '';
          }}
        />
        {busy ? 'Leyendo…' : '📦 Subir planilla de embalajes'}
      </label>
      {error && <p className="error">{error}</p>}
      {msg && <p className="small">{msg}</p>}

      {cover.total > 0 && (
        <>
          <div className="import-stats">
            <span><b>{fmtNum(cover.withDims)}</b> piezas en stock con medida</span>
            <span className={cover.missing.length ? 'warn' : ''}><b>{fmtNum(cover.missing.length)}</b> sin medida</span>
          </div>
          {cover.missing.length > 0 && (
            <>
              <table className="table preview">
                <thead>
                  <tr><th>Pieza sin medida</th><th>Descripción</th><th className="num">Ubic.</th></tr>
                </thead>
                <tbody>
                  {cover.missing.slice(0, 8).map((m) => (
                    <tr key={m.pn}>
                      <td>{m.pn}</td>
                      <td>{m.desc ?? '—'}</td>
                      <td className="num">{fmtNum(m.locs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button className="link small" onClick={exportMissing}>
                ⬇ Descargar lista de piezas sin medida ({fmtNum(cover.missing.length)}) para completar
              </button>
            </>
          )}
        </>
      )}
    </>
  );
}
