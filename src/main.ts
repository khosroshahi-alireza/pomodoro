import './styles.css';
import './theme'; // registers window.revealTheme (used by the landing + app)
import { detectLang, setLang } from './i18n';
import { initLanding } from './landing';
import { initAuth } from './auth';

// Apply the browser/persisted language before first paint so RTL/LTR is correct immediately.
setLang(detectLang());
initLanding();
initAuth();
