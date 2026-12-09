import { useEffect } from 'react';
import { packKey } from '../domain/packaging';
import { useStore } from '../state/store';

/**
 * Abre el 3D directo en una ubicación o una pieza: Deposito3D.html#A2.3 o #OTK-10234.
 * Lo usan otras herramientas (por ejemplo, la hoja de picking del Planificador) para mostrar dónde está el material.
 */
export function useDeepLink() {
  useEffect(() => {
    const go = () => {
      let token = '';
      try {
        token = decodeURIComponent(window.location.hash.slice(1)).trim();
      } catch {
        return;
      }
      if (!token) return;
      const s = useStore.getState();
      const up = token.toUpperCase();
      const loc = [...s.warehouse.locationIndex.keys()].find((c) => c.toUpperCase() === up);
      if (loc) {
        s.setScreen('app');
        s.setTab('detalle');
        s.select({ kind: 'location', code: loc }, { fly: true });
        return;
      }
      const pn = [...s.index.byPart.keys()].find((p) => packKey(p) === packKey(token));
      if (pn) {
        s.setScreen('app');
        s.setTab('detalle');
        s.select({ kind: 'part', partNumber: pn }, { fly: true });
      }
    };
    // Esperar a que la escena arme la cámara antes de volar.
    const t = window.setTimeout(go, 600);
    window.addEventListener('hashchange', go);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('hashchange', go);
    };
  }, []);
}
