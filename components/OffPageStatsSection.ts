import type { App } from 'obsidian';
import type { Scene } from '../models/Scene';
import type { ArcRecord } from '../services/ArcManager';
import { normalizePlotlineName } from '../services/ArcManager';
import type { PlotWarning } from '../services/Validator';
import { resolveRealizingScene } from '../utils/arcRealization';
import { tr } from '../i18n';

export interface OffPageLineCoverage {
    line: string;
    scenes: number;
    stages: Scene[];
    realized: { arc: Scene; scene: Scene }[];
    open: Scene[];
}

export function computeOffPageCoverage(
    app: App,
    arcs: readonly ArcRecord[],
    scopedScenes: Scene[],
    projectScenes: Scene[],
): OffPageLineCoverage[] {
    const targets = projectScenes.filter(scene => !scene.arcAnchor && !scene.corkboardNote);
    return arcs.filter(arc => arc.offPage === true)
        .filter(arc => projectScenes.some(scene => scene.tags?.some(tag =>
            normalizePlotlineName(tag) === normalizePlotlineName(arc.name))))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(arc => {
            const key = normalizePlotlineName(arc.name);
            const onLine = scopedScenes.filter(scene => scene.tags?.some(tag => normalizePlotlineName(tag) === key));
            const stages = onLine.filter(scene => scene.arcAnchor)
                .sort((a, b) => (Number(a.act) || 0) - (Number(b.act) || 0)
                    || (a.sequence ?? 0) - (b.sequence ?? 0));
            const realized: OffPageLineCoverage['realized'] = [];
            const open: Scene[] = [];
            for (const stage of stages) {
                const scene = resolveRealizingScene(app, stage, targets);
                if (scene) realized.push({ arc: stage, scene });
                else open.push(stage);
            }
            return { line: arc.name, scenes: onLine.length - stages.length, stages, realized, open };
        });
}

export function offPageCardValue(coverage: OffPageLineCoverage[]): string {
    const total = coverage.reduce((count, line) => count + line.stages.length, 0);
    const realized = coverage.reduce((count, line) => count + line.realized.length, 0);
    return `${realized} / ${total}`;
}

export function adjustOffPageWarnings(
    warnings: PlotWarning[],
    coverage: OffPageLineCoverage[],
    includeOpenStageWarnings = true,
): PlotWarning[] {
    if (coverage.length === 0) return warnings;
    const lineNames = coverage.map(line => normalizePlotlineName(line.line));
    const kept = warnings.filter(w => {
        if (w.category !== 'Plotlines') return true;
        return w.plotline === undefined || !lineNames.includes(normalizePlotlineName(w.plotline));
    });
    for (const line of coverage) {
        if (!includeOpenStageWarnings || line.open.length === 0) continue;
        const names = line.open.slice(0, 5).map(scene => scene.title || scene.filePath);
        const more = line.open.length - names.length;
        kept.push({
            severity: 'info',
            category: 'Off page',
            message: tr('Off page line "{line}": {count} stage{part} not yet told in a scene ({names}{part2})', { line: line.line, count: line.open.length, part: line.open.length === 1 ? ' is' : 's are', names: names.join(', '), part2: more > 0 ? tr(' and {more} more', { more }) : '' }),
            scenePaths: line.open.map(scene => scene.filePath),
        });
    }
    return kept;
}

export function renderOffPageCoverage(
    body: HTMLElement,
    coverage: OffPageLineCoverage[],
    openScene: (scene: Scene) => void,
): void {
    body.createEl('p', {
        cls: 'stats-hint',
        text: tr('Arc points on off-page plotlines and whether they are already told in a scene. Link a stage to its scene in the inspector.'),
    });
    for (const line of coverage) {
        const details = body.createEl('details', { cls: 'off-page-coverage-line' });
        details.open = line.open.length > 0 && line.open.length <= 8;
        const summary = details.createEl('summary');
        summary.createSpan({ cls: 'off-page-coverage-name', text: line.line });
        const total = line.stages.length;
        const percent = total ? Math.round((line.realized.length / total) * 100) : 0;
        const bar = summary.createSpan({ cls: 'off-page-coverage-bar' });
        bar.createSpan({ cls: 'off-page-coverage-fill' }).style.width = `${percent}%`;
        summary.createSpan({
            cls: 'off-page-coverage-count',
            text: tr(' {count} / {total} realized · {scenes} scene{s}', { count: line.realized.length, total, scenes: line.scenes, s: line.scenes === 1 ? '' : 's' }),
        });

        if (line.open.length > 0) {
            details.createDiv({ cls: 'off-page-coverage-subhead', text: tr('Not yet told') });
            const list = details.createEl('ul');
            for (const stage of line.open) {
                const link = list.createEl('li').createEl('a', { text: stage.title || stage.filePath, href: '#' });
                link.addEventListener('click', event => { event.preventDefault(); openScene(stage); });
            }
        }
        if (line.realized.length > 0) {
            details.createDiv({ cls: 'off-page-coverage-subhead', text: tr('Told in') });
            const list = details.createEl('ul');
            for (const item of line.realized) {
                const row = list.createEl('li');
                const stageLink = row.createEl('a', { text: item.arc.title || item.arc.filePath, href: '#' });
                stageLink.addEventListener('click', event => { event.preventDefault(); openScene(item.arc); });
                row.appendText(' → ');
                const sceneLink = row.createEl('a', { text: item.scene.title || item.scene.filePath, href: '#' });
                sceneLink.addEventListener('click', event => { event.preventDefault(); openScene(item.scene); });
            }
        }
    }
}