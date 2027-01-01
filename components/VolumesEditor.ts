
function deadlineInputValue(value: unknown): string {
    if (value instanceof Date && Number.isFinite(value.getTime())) {
        return value.toISOString().slice(0, 10);
    }
    return typeof value === 'string' ? value.slice(0, 10) : '';
}
import { Modal, Notice, Setting } from 'obsidian';
import type SceneCardsPlugin from '../main';
import { runAsyncCallback } from '../utils/asyncCallback';
import { nextVolumeId, normalizeVolumes, parseVolumeActInput, type VolumeDefinition } from '../utils/volumes';
import { tr } from '../i18n';

export function openVolumesEditor(plugin: SceneCardsPlugin): void {
    const project = plugin.sceneManager.activeProject;
    if (!project) {
        new Notice(tr('Open a StoryLine project before managing volumes.'));
        return;
    }
    new VolumesEditor(plugin, project).open();
}

class VolumesEditor extends Modal {
    private readonly volumes: VolumeDefinition[];
    private readonly actInputs = new Map<string, string>();
    private volumeIdSeq: number;

    constructor(private readonly plugin: SceneCardsPlugin, private readonly project: NonNullable<SceneCardsPlugin['sceneManager']['activeProject']>) {
        super(plugin.app);
        this.volumes = (project.volumes ?? []).map(volume => ({ ...volume, acts: [...volume.acts] }));
        this.volumeIdSeq = project.volumeIdSeq ?? 0;
        for (const volume of this.volumes) this.actInputs.set(volume.id, volume.acts.join(', '));
    }

    onOpen(): void {
        this.contentEl.empty();
        this.contentEl.addClass('storyline-volumes-editor');
        this.contentEl.createEl('h2', { text: tr('Manage volumes') });
        const list = this.contentEl.createDiv('storyline-volumes-editor-list');
        const errors = this.contentEl.createDiv({ cls: 'storyline-volumes-editor-errors' });

        const render = () => {
            list.empty();
            for (const [index, volume] of this.volumes.entries()) {
                const row = list.createDiv('storyline-volume-editor-row');
                row.createEl('h3', { text: volume.title || tr('Volume {n}', { n: index + 1 }) });
                new Setting(row)
                    .setName(tr('Title'))
                    .addText(text => text.setValue(volume.title).onChange(value => {
                        volume.title = value;
                        row.querySelector('h3')?.setText(value || tr('Volume {n}', { n: index + 1 }));
                    }));
                new Setting(row)
                    .setName(tr('Acts'))
                    .setDesc(tr('Numbers and ranges, for example 1-3, 5'))
                    .addText(text => text
                        .setValue(this.actInputs.get(volume.id) ?? '')
                        .onChange(value => this.actInputs.set(volume.id, value)));
                new Setting(row)
                    .setName(tr('Word goal'))
                    .addText(text => {
                        text.setPlaceholder(tr('Optional'))
                            .setValue(typeof volume.wordGoal === 'string' || typeof volume.wordGoal === 'number'
                                ? String(volume.wordGoal)
                                : '');
                        text.inputEl.type = 'number';
                        text.inputEl.min = '1';
                        text.inputEl.step = '1';
                        text.onChange(value => { volume.wordGoal = value.trim() ? value : undefined; });
                    });
                new Setting(row)
                    .setName(tr('Character goal'))
                    .addText(text => {
                        text.setPlaceholder(tr('Optional'))
                            .setValue(typeof volume.charGoal === 'string' || typeof volume.charGoal === 'number'
                                ? String(volume.charGoal)
                                : '');
                        text.inputEl.type = 'number';
                        text.inputEl.min = '1';
                        text.inputEl.step = '1';
                        text.onChange(value => { volume.charGoal = value.trim() ? value : undefined; });
                    });
                new Setting(row)
                    .setName(tr('Deadline'))
                    .addText(text => text
                        .setPlaceholder('YYYY-MM-DD')
                        .setValue(deadlineInputValue(volume.deadline))
                        .onChange(value => { volume.deadline = value.trim() || undefined; }));
                new Setting(row).addButton(button => button
                    .setButtonText(tr('Remove'))
                    .onClick(() => {
                        this.volumes.splice(index, 1);
                        this.actInputs.delete(volume.id);
                        render();
                    })
                    .buttonEl.addClass('mod-warning'));
            }
        };
        render();

        new Setting(this.contentEl)
            .addButton(button => button.setButtonText(tr('Add volume')).onClick(() => {
                const id = nextVolumeId(this.volumes, this.volumeIdSeq);
                const number = Number(/^v(\d+)$/i.exec(id)?.[1] ?? 0);
                this.volumeIdSeq = Math.max(this.volumeIdSeq, number);
                this.volumes.push({ id, title: tr('Volume {n}', { n: this.volumes.length + 1 }), acts: [] });
                this.actInputs.set(id, '');
                errors.empty();
                render();
            }));

        const actions = this.contentEl.createDiv('structure-close-row');
        actions.createEl('button', { text: tr('Save'), cls: 'mod-cta' }).addEventListener('click', () => runAsyncCallback(async () => {
            const parsedActs = new Map<string, number[]>();
            const owners = new Map<number, string>();
            const issues: string[] = [];
            for (const [index, volume] of this.volumes.entries()) {
                if (!volume.title.trim()) issues.push(tr('Volume {n} needs a title.', { n: index + 1 }));
                const parsed = parseVolumeActInput(this.actInputs.get(volume.id) ?? '');
                parsedActs.set(volume.id, parsed.acts);
                if (parsed.invalidTokens.length) {
                    issues.push(tr('Volume {title} has invalid act values: {invalidTokens}.', { title: volume.title || index + 1, invalidTokens: parsed.invalidTokens.join(', ') }));
                }
                if (parsed.acts.length === 0) issues.push(tr('Volume {title} needs at least one assignable act.', { title: volume.title || index + 1 }));
                for (const act of parsed.acts) {
                    const owner = owners.get(act);
                    if (owner) issues.push(tr('Act {act} is assigned to both {owner} and {title}.', { act, owner, title: volume.title || tr('Volume {n}', { n: index + 1 }) }));
                    else owners.set(act, volume.title || tr('Volume {n}', { n: index + 1 }));
                }
                const goal = volume.wordGoal === undefined ? undefined : Number(volume.wordGoal);
                if (goal !== undefined && (!Number.isSafeInteger(goal) || goal <= 0)) {
                    issues.push(tr('Volume {title} needs a positive whole-number word goal.', { title: volume.title || index + 1 }));
                }
                const charGoal = volume.charGoal === undefined ? undefined : Number(volume.charGoal);
                if (charGoal !== undefined && (!Number.isSafeInteger(charGoal) || charGoal <= 0)) {
                    issues.push(tr('Volume {title} needs a positive whole-number character goal.', { title: volume.title || index + 1 }));
                }
                const deadline = deadlineInputValue(volume.deadline);
                const deadlineDate = new Date(`${deadline}T00:00:00.000Z`);
                if (deadline && (!/^\d{4}-\d{2}-\d{2}$/.test(deadline)
                    || Number.isNaN(deadlineDate.getTime())
                    || deadlineDate.toISOString().slice(0, 10) !== deadline)) {
                    issues.push(tr('Volume {title} needs a valid YYYY-MM-DD deadline.', { title: volume.title || index + 1 }));
                }
            }
            if (issues.length) {
                errors.setText(issues.join(' '));
                new Notice(tr('Fix the volume details before saving.'));
                return;
            }

            this.project.volumes = normalizeVolumes(this.volumes.map(volume => ({
                ...volume,
                title: volume.title.trim(),
                acts: parsedActs.get(volume.id) ?? [],
                wordGoal: volume.wordGoal === undefined ? undefined : Number(volume.wordGoal),
                charGoal: volume.charGoal === undefined ? undefined : Number(volume.charGoal),
                deadline: deadlineInputValue(volume.deadline) || undefined,
            })), this.volumeIdSeq).volumes;
            this.project.volumeIdSeq = this.volumeIdSeq;
            await this.plugin.sceneManager.saveProjectFrontmatter(this.project);
            await this.plugin.refreshOpenViews();
            this.close();
        }));
        actions.createEl('button', { text: tr('Cancel') }).addEventListener('click', () => this.close());
    }
}