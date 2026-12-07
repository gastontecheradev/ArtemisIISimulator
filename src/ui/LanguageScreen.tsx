import { chooseLanguage } from './store';

/** First menu: language of the interface and the simulation. English is the default. */
export function LanguageScreen(): JSX.Element {
  return (
    <div className="modal intro">
      <div className="modal-card intro-card lang-card">
        <header className="card-bar">
          <span>Artemis II Simulator</span>
          <span className="card-bar-aux">Language · Idioma</span>
        </header>
        <div className="lang-buttons">
          <button className="lang-btn" onClick={() => chooseLanguage('en')}>
            <span className="lang-code">EN</span>
            <span className="lang-name">English</span>
          </button>
          <button className="lang-btn" onClick={() => chooseLanguage('es')}>
            <span className="lang-code">ES</span>
            <span className="lang-name">Español</span>
          </button>
        </div>
        <p className="dim intro-foot">
          EN: Educational project, not affiliated with or endorsed by NASA. Figures come from a simplified physics model: they are illustrative, not official mission data.
        </p>
        <p className="dim intro-foot">
          ES: Proyecto educativo, no afiliado ni avalado por NASA. Las cifras salen de un modelo físico simplificado: son ilustrativas, no datos oficiales de la misión.
        </p>
      </div>
    </div>
  );
}
