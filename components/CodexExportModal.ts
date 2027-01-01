import { Modal, Notice, Setting } from 'obsidian';
import type SceneCardsPlugin from '../main';
import { CodexExportService, type CodexExportSelection } from '../services/CodexExportService';
import { tr } from '../i18n';

export class CodexExportModal extends Modal {
    private plugin: SceneCardsPlugin;
    private service: CodexExportService;

    constructor(plugin: SceneCardsPlugin) {
        super(plugin.app);
        this.plugin = plugin;
        this.service = new CodexExportService(plugin);
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('storyline-export-modal');
        this.modalEl.addClass('mod-storyline-export');
        contentEl.createEl('h2', { text: tr('Export Codex') });

        const project = this.plugin.sceneManager.activeProject;
        if (!project) {
            contentEl.createEl('p', { text: tr('No active project. Open a project first.') });
            return;
        }

        contentEl.createEl('p', { text: tr('Project: {title}', { title: project.title }), cls: 'storyline-export-project-name' });
        const selection: CodexExportSelection = {
            characters: true,
            worlds: true,
            locations: true,
            codex: this.service.getCategoryOptions().map(category => category.id),
        };

        new Setting(contentEl)
            .setName(tr('Characters'))
            .addToggle(toggle => toggle.setValue(selection.characters).onChange(value => { selection.characters = value; }));
        new Setting(contentEl)
            .setName(tr('Worlds'))
            .addToggle(toggle => toggle.setValue(selection.worlds).onChange(value => { selection.worlds = value; }));
        new Setting(contentEl)
            .setName(tr('Locations'))
            .addToggle(toggle => toggle.setValue(selection.locations).onChange(value => { selection.locations = value; }));

        const categories = this.service.getCategoryOptions();
        if (categories.length) contentEl.createEl('h3', { text: tr('Codex categories') });
        for (const category of categories) {
            new Setting(contentEl)
                .setName(tr(category.label))
                .addToggle(toggle => toggle.setValue(true).onChange(value => {
                    selection.codex = value
                        ? Array.from(new Set([...selection.codex, category.id]))
                        : selection.codex.filter(id => id !== category.id);
                }));
        }

        const actions = contentEl.createDiv({ cls: 'storyline-export-actions' });
        const exportButton = actions.createEl('button', { text: tr('Export'), cls: 'mod-cta' });
        exportButton.setAttr('type', 'button');
        const runExport = async (): Promise<void> => {
            if (!selection.characters && !selection.worlds && !selection.locations && selection.codex.length === 0) {
                new Notice(tr('Select at least one Codex group to export.'));
                return;
            }
            exportButton.disabled = true;
            exportButton.textContent = tr('Exporting…');
            try {
                await this.service.export(selection);
                this.close();
            } catch (error) {
                new Notice(tr('Codex export failed: {error}', { error: String(error) }));
                exportButton.disabled = false;
                exportButton.textContent = tr('Export');
            }
        };
        exportButton.addEventListener('click', () => {
            void runExport();
        });

        const cancelButton = actions.createEl('button', { text: tr('Cancel') });
        cancelButton.setAttr('type', 'button');
        cancelButton.addEventListener('click', () => this.close());
    }

    onClose(): void {
        this.contentEl.empty();
    }
}