// Загружает ядро, врачебный движок и модуль «Митобустеры» в контекст Node (как в собранной странице)
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..'), tech = path.join(root, '..', 'compat-calc'), doc = path.join(root, '..', 'doctor');
const SRC = ['core', 'rules', 'engine'].map(f => path.join(tech, 'src', f + '.js'))
  .concat(['doc-data', 'doc-engine', 'doc-forms'].map(f => path.join(doc, 'src', f + '.js')), path.join(tech, 'src/site-core.js'), path.join(doc, 'src/doc-site.js'),
    ['mito-parse', 'mito-engine', 'mito-pack'].map(f => path.join(root, 'src', f + '.js')));
// подстановки сборки: база сайта, правила врача, настройки
const inject = js => js.replace('/*SITE*/null', () => fs.readFileSync(path.join(tech, 'data/site_catalog.json'), 'utf8'))
  .replace('/*MITO_RULES*/null', () => fs.readFileSync(path.join(root, 'data/mito_rules.json'), 'utf8').trim())
  .replace('/*MITO_CFG*/null', () => fs.readFileSync(path.join(root, 'data/mito_config.json'), 'utf8').trim());
const EXPORT = ['SITE', 'BY', 'sid', 'siteDose', 'zoneOf', 'siteInc', 'analyzeDoc', 'contraFor', 'dupKey', 'CONDITIONS', 'synBetween', 'extractLines', 'parseReport', 'parsedZone', 'MITO_RULES', 'MITO_CFG',
  'mitoZones', 'mitoStack', 'mitoDynamics', 'mitoGroupMembers', 'mitoCombos', 'MITO_ALL', 'mitoPack', 'mitoOrderText', 'mitoOrderPayload'];
function load() {
  const json = fs.readFileSync(path.join(tech, 'data/molecules.json'), 'utf8');
  const ctx = { document: { getElementById: () => ({ textContent: json }) }, console };
  vm.createContext(ctx);
  vm.runInContext(inject(SRC.map(f => fs.readFileSync(f, 'utf8')).join('\n;\n')) + `\n;globalThis.API = { ${EXPORT.join(', ')} };`, ctx);
  return ctx.API;
}
module.exports = { load, SRC, inject };
