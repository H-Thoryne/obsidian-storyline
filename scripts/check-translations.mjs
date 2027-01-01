/**
 * Checks that every interface string has a Hungarian translation and that the
 * translation uses only placeholders that exist in the English text.
 *
 *     npm run check:i18n             report problems
 *     npm run check:i18n -- --list   print the missing strings as JSON
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

/** Properties shown to the user in the tables below; they are translated on display. */
const TABLE_PROPERTIES = new Set(['label', 'title', 'placeholder', 'name', 'description', 'summary', 'bodyTemplate']);
const TABLE_FILES = new Set([
    'models/Character.ts', 'models/Codex.ts', 'models/Location.ts', 'models/Research.ts', 'models/Scene.ts',
    'components/ViewSwitcher.ts', 'views/SceneInspectorView.ts',
]);
/** Constants whose every string is shown to the user. */
const TEXT_CONSTANTS = new Set([
    'CHARACTER_ROLES', 'LOCATION_TYPES', 'TIMELINE_MODE_LABELS', 'COLOR_SCHEME_LABELS', 'COLOR_SCHEME_HINTS',
    'STICKY_NOTE_COLOR_NAMES', 'STICKY_NOTE_THEME_LABELS', 'STICKY_NOTE_THEME_HINTS', 'SORT_LABELS', 'RELATION_TYPES_BY_CATEGORY',
]);
const TEXT_MAPS = new Set(['actLabels', 'chapterLabels']);
/** Strings that reach tr() through a variable and cannot be found automatically. */
const DYNAMIC_KEYS = [
    // Groups, lanes and plot warnings
    'No Act', 'No Chapter', 'No Status', 'No POV', 'No Plotline', '(empty)', '(none)', '(no POV)', '(no character)',
    '(no location)', '(no tag)', '(no plotline)', 'Uncategorized', 'Unassigned', 'Prologue', 'Epilogue', 'Off page',
    'Timeline', 'Characters', 'Plotlines', 'Setup/Payoff', 'Structure', 'Pacing',
    'idea', 'outlined', 'draft', 'written', 'revised', 'final',
    // Sections and field types
    'Entity Relationships', 'Custom Fields', 'Scene', 'Text', 'Textarea', 'Dropdown', 'Number', 'Date', 'Checkbox', 'Toggle',
    'text', 'textarea', 'dropdown', 'multi-select', 'number', 'date', 'checkbox', 'toggle', 'relation', 'custom',
    'act', 'chapter', 'Character', 'Location', 'World', 'Codex',
    // Singular Codex category names
    'Item', 'Creature', 'Organization', 'System',
];

const sources = new Map();
const add = (key, file) => { if (/\p{L}/u.test(key) && !sources.has(key)) sources.set(key, file); };
const isText = node => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
const literals = node => isText(node) ? [node.text]
    : ts.isConditionalExpression(node) ? [...literals(node.whenTrue), ...literals(node.whenFalse)]
        : ts.isBinaryExpression(node) ? [...literals(node.left), ...literals(node.right)] : [];
const parse = file => ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.ts'], { encoding: 'utf8' })
    .split('\n').filter(file => file && !file.endsWith('.d.ts') && !file.startsWith('node_modules/'));

for (const file of files) {
    const visit = (node, constant) => {
        if (ts.isVariableDeclaration(node) && !constant) constant = node.name.getText();
        if (ts.isCallExpression(node) && ['tr', 'trCapitalized'].includes(node.expression.getText()) && node.arguments[0]) {
            for (const text of literals(node.arguments[0])) add(text, file);
        }
        if (ts.isCallExpression(node) && /(renderCollapsible|createSettingsSection)$/.test(node.expression.getText())) {
            for (const argument of node.arguments) {
                const text = isText(argument) ? argument.text : ts.isTemplateExpression(argument) ? argument.head.text : '';
                if (/^[A-Z]/.test(text)) add(text.replace(/\s*\(.*/, ''), file);
            }
        }
        if (isText(node) && TEXT_CONSTANTS.has(constant) && node.parent.name !== node) add(node.text, file);
        if (ts.isPropertyAssignment(node)) {
            const name = node.name.text;
            const isOption = file === 'utils/locale.ts' && constant === 'QUOTE_STYLE_OPTIONS' && name === 'label';
            if (isText(node.initializer) && (isOption || (TABLE_FILES.has(file) && TABLE_PROPERTIES.has(name)))) add(node.initializer.text, file);
            if (TEXT_MAPS.has(name) && TABLE_FILES.has(file)) ts.forEachChild(node.initializer, entry => {
                if (ts.isPropertyAssignment(entry) && isText(entry.initializer)) add(entry.initializer.text, file);
            });
        }
        ts.forEachChild(node, child => visit(child, constant));
    };
    if (!file.startsWith('i18n/')) visit(parse(file), '');
}
for (const key of DYNAMIC_KEYS) add(key, 'scripts/check-translations.mjs');
add('Act {n}', 'i18n/index.ts');
add('Chapter {n}', 'i18n/index.ts');

const dictionary = new Map();
const problems = [];
const readDictionary = node => {
    if (ts.isPropertyAssignment(node) && isText(node.initializer)) {
        const key = node.name.text;
        if (dictionary.has(key)) problems.push(`Duplicate key: ${JSON.stringify(key)}`);
        dictionary.set(key, node.initializer.text);
    }
    ts.forEachChild(node, readDictionary);
};
readDictionary(parse('i18n/hu.ts'));

const missing = [...sources].filter(([key]) => !dictionary.has(key));
if (process.argv.includes('--list')) {
    console.log(JSON.stringify(Object.fromEntries(missing), null, 1));
} else {
    const placeholders = text => new Set(text.match(/\{\w+\}/g) ?? []);
    for (const [key, file] of missing) problems.push(`Missing (${file}): ${JSON.stringify(key)}`);
    for (const [key, text] of dictionary) {
        if (!sources.has(key)) problems.push(`Unused: ${JSON.stringify(key)}`);
        for (const name of placeholders(text)) {
            if (!placeholders(key).has(name)) problems.push(`Unknown placeholder ${name} in the translation of ${JSON.stringify(key)}`);
        }
    }
    for (const problem of problems) console.error(problem);
    console.log(`${sources.size} strings, ${dictionary.size} translations, ${problems.length} problems`);
    process.exitCode = problems.length > 0 ? 1 : 0;
}
