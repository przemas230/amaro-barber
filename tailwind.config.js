// Kolory i czcionki są zapisane w index.html (tailwind.config = {...}), żeby działał on też bez budowania.
const fs = require('node:fs'), path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const wpis = html.match(/tailwind\.config = (\{[\s\S]*?\n\})\s*<\/script>/);
if (!wpis) throw new Error('Nie znaleziono tailwind.config w index.html.');
module.exports = {
  ...new Function(`return ${wpis[1]}`)(),
  content: ['index.html', 'grafik.js', 'podpowiedzi.js', 'telefon.js', 'powiadomienia.js', 'konto.js', 'strona/*.mjs', 'strona/*.js'].map(p => path.join(__dirname, p)),
};
