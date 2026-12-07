import assetsMd from '../../ASSETS.md?raw';
import { useT } from './i18n';

interface Asset {
  file: string;
  url: string;
  nasaId: string;
  credit: string;
  date: string;
}

/** Reads the "Imágenes en uso" table from ASSETS.md: the credits are generated from that registry. */
function parseAssets(md: string): Asset[] {
  const section = md.split(/^## /m).find((part) => part.startsWith('Imágenes en uso')) ?? '';
  return section
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .slice(2) // header and separator
    .map((line) => line.split('|').slice(1, -1).map((c) => c.trim()))
    .filter((c) => c.length >= 5 && c[0] !== '')
    .map(([file, url, nasaId, credit, date]) => ({ file, url, nasaId, credit, date }));
}

export function Credits({ onClose }: { onClose: () => void }): JSX.Element {
  const t = useT();
  const assets = parseAssets(assetsMd);
  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card credits-card" onClick={(e) => e.stopPropagation()}>
        <header className="card-bar">
          <span>{t('cr.title')}</span>
          <span className="card-bar-aux">Artemis II Simulator</span>
        </header>
        <p>{t('cr.nasa')}</p>
        {assets.length > 0 ? (
          <ul className="credit-list">
            {assets.map((a) => (
              <li key={a.file}>
                <b>{a.file}</b> · {a.credit}
                {a.nasaId ? ` · ${a.nasaId}` : ''} ·{' '}
                <a href={a.url} target="_blank" rel="noreferrer">
                  {t('cr.origin')}
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="dim">{t('cr.none')}</p>
        )}
        <p>{t('cr.model')}</p>
        <p className="dim">{t('cr.sources')}</p>
        {/* ODbL: the pad's positions come from OpenStreetMap (sim/constants.ts, [OSM]). */}
        <p className="dim">
          {t('cr.osm')}{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            openstreetmap.org/copyright
          </a>
        </p>
        <p className="dim">{t('cr.font')}</p>
        <div className="end-actions">
          <button className="btn primary" onClick={onClose}>
            {t('cr.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
